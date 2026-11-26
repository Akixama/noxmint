import {
  LocalKeys, SOL_MINT, Wallet, buildDepositTransaction, buildRegistrationTransaction, buildTransferTransaction,
  buildWithdrawalTransaction, createSprClient, getPrivateTokenBalances, getPrivateTransactions, syncWallet,
  type Address, type Bytes32,
} from '@heliuslabs/spr';
import { SignedTeePolicy } from '@heliuslabs/spr/client';
import { ed25519DerivationMessage } from '@heliuslabs/spr/keypair';
import { fetchUserRecord } from '@heliuslabs/spr/wallet';
import { getBase64Decoder, getSignatureFromTransaction, getTransactionDecoder, getTransactionEncoder, type Transaction } from '@solana/kit';
import { getWallets } from '@wallet-standard/app';
import type { PublicKey } from '@solana/web3.js';
import { CHAIN_ID, NETWORK } from './network';
import { WasmFactory, hasWasmSimd } from '@lightprotocol/hasher.rs';
import sisdWasmUrl from '../node_modules/@lightprotocol/hasher.rs/dist/light_wasm_hasher_bg.wasm?url';
import simdWasmUrl from '../node_modules/@lightprotocol/hasher.rs/dist/hasher_wasm_simd_bg.wasm?url';

export { SOL_MINT };
export type MessageSigner = { publicKey: PublicKey; signMessage(message: Uint8Array, display?: string): Promise<Uint8Array | { signature: Uint8Array }> };
export type PrivateHolding = { mint: string; amount: bigint; notes: number };
export type PrivateActivity = { kind: string; direction: string; mint: string; amount: bigint; signature: string; slot: bigint };

type StandardAccount = { address: string; chains: readonly string[]; features: readonly string[] };
type SignFeature = {
  supportedTransactionVersions: readonly (number | 'legacy')[];
  signTransaction(...inputs: Array<{ account: StandardAccount; transaction: Uint8Array; chain?: string }>): Promise<Array<{ signedTransaction: Uint8Array }>>;
};

/** The wallet's Wallet Standard signer for this address, if it can sign version 1 transactions. */
async function versionOneSigner(owner: string) {
  const wallets = getWallets().get();
  for (const wallet of wallets) {
    const sign = wallet.features['solana:signTransaction'] as SignFeature | undefined;
    if (!sign) continue;
    let account = wallet.accounts.find((a) => a.address === owner);
    if (!account) {
      const connect = wallet.features['standard:connect'] as { connect(input?: { silent?: boolean }): Promise<{ accounts: readonly StandardAccount[] }> } | undefined;
      try { account = (await connect?.connect({ silent: true }))?.accounts.find((a) => a.address === owner) as typeof account; } catch { /* not this wallet */ }
    }
    if (!account) continue;
    if (!sign.supportedTransactionVersions.includes(1)) {
      throw new Error(`${wallet.name} can't sign Solana version 1 transactions yet, which Privacy Rings uses. Update the wallet, or try Phantom, Solflare or Backpack on desktop.`);
    }
    return { name: wallet.name, sign, account: account as StandardAccount };
  }
  throw new Error('Your wallet does not expose a Wallet Standard transaction signer for this address.');
}

let wasmReady: Promise<void> | null = null;
const loadWasm = () => (wasmReady ??= hasWasmSimd()
  ? WasmFactory.loadModule({ simd: true, wasm: { simd: simdWasmUrl } }).then(() => undefined)
  : WasmFactory.loadModule({ simd: false, wasm: { sisd: sisdWasmUrl } }).then(() => undefined));

/**
 * Opens a private balance for one browser session. The wallet signs a fixed derivation message once;
 * the derived keys live in memory until close() and are never stored or sent to Noxmint.
 */
export async function openPrivateSession(provider: MessageSigner, rpcUrl: string, gatewayUrl: string) {
  const owner = provider.publicKey.toBase58() as Address;
  const signed = await provider.signMessage(ed25519DerivationMessage(provider.publicKey.toBytes() as Bytes32), 'utf8');
  const derivationSeed = signed instanceof Uint8Array ? signed : signed.signature;
  if (!(derivationSeed instanceof Uint8Array) || derivationSeed.length !== 64) throw new Error('Wallet did not return a valid privacy key signature.');
  let keys: LocalKeys | null = null;
  try {
    await loadWasm();
    const client = await createSprClient({ solanaRpcUrl: rpcUrl, indexerUrl: gatewayUrl, proverUrl: gatewayUrl, proverTee: SignedTeePolicy.forNetwork(NETWORK) });
    keys = LocalKeys.fromDerivationSeed({ solanaPublicKey: owner, derivationSeed }, client.proofService);
    const wallet = new Wallet({ identity: keys.address() });
    let registered = !!(await fetchUserRecord({ rpc: client, owner }));
    if (registered) await syncWallet({ client, wallet, keys });
    const live = () => { if (!keys) throw new Error('Private balance is locked. Open it again.'); return keys; };

    /** Has the connected wallet sign a version 1 transaction, sends it through our RPC, then resyncs. */
    async function submit(transaction: Transaction) {
      const signer = await versionOneSigner(owner);
      const wire = new Uint8Array(getTransactionEncoder().encode(transaction));
      const [{ signedTransaction }] = await signer.sign.signTransaction({ account: signer.account, transaction: wire, chain: CHAIN_ID });
      const signedTx = getTransactionDecoder().decode(signedTransaction);
      const signature = getSignatureFromTransaction(signedTx);
      const base64 = getBase64Decoder().decode(signedTransaction) as Parameters<typeof client.solanaRpc.sendTransaction>[0];
      await client.solanaRpc.sendTransaction(base64, { encoding: 'base64', preflightCommitment: 'confirmed' }).send();
      const slot = await client.confirmTransaction(signature);
      await syncWallet({ client, wallet, keys: live(), config: { requireSlot: slot } });
      return signature as string;
    }

    return {
      owner: owner as string,
      get registered() { return registered; },
      holdings(): PrivateHolding[] {
        return getPrivateTokenBalances(wallet).filter((b) => b.amount > 0n).map((b) => ({ mint: b.mint as string, amount: b.amount, notes: b.utxos.length }));
      },
      activity(limit = 12): PrivateActivity[] {
        return [...getPrivateTransactions(wallet)].sort((a, b) => Number(b.id.slot - a.id.slot)).slice(0, limit)
          .map((t) => ({ kind: t.kind, direction: t.direction, mint: t.asset as string, amount: t.amount, signature: t.id.signature as string, slot: t.id.slot }));
      },
      async refresh() { if (registered) await syncWallet({ client, wallet, keys: live() }); },
      async register() {
        const tx = await buildRegistrationTransaction({ client, owner, address: live().address() });
        const signature = tx ? await submit(tx) : null;
        registered = true;
        return signature;
      },
      /** Public → private. SPL deposits need the wallet's token account for that mint. */
      async deposit(mint: string, amount: bigint, tokenAccount?: string) {
        const isSol = mint === SOL_MINT;
        return submit(await buildDepositTransaction({
          client, feePayer: owner, recipient: live().address(), amount,
          ...(isSol ? {} : { asset: mint as Address, splTokenAccount: tokenAccount as Address }),
        }));
      },
      /** Private → private. The recipient must have registered a private balance. */
      async send(recipient: string, mint: string, amount: bigint) {
        return submit(await buildTransferTransaction({ client, wallet, keys: live(), feePayer: owner, recipient: recipient as Address, amount, ...(mint === SOL_MINT ? {} : { asset: mint as Address }) }));
      },
      /** Private → public, to any Solana address. */
      async withdraw(recipient: string, mint: string, amount: bigint) {
        return submit(await buildWithdrawalTransaction({ client, wallet, keys: live(), feePayer: owner, recipient: recipient as Address, amount, ...(mint === SOL_MINT ? {} : { asset: mint as Address }) }));
      },
      close() { keys?.destroy(); keys = null; },
    };
  } catch (error) {
    keys?.destroy();
    throw error;
  } finally {
    derivationSeed.fill(0);
  }
}

export type PrivateSession = Awaited<ReturnType<typeof openPrivateSession>>;
