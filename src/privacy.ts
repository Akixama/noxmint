import { LocalKeys, SOL_MINT, Wallet, createSprClient, syncWallet, type Address, type Bytes32 } from '@heliuslabs/spr';
import { SignedTeePolicy } from '@heliuslabs/spr/client';
import { ed25519DerivationMessage } from '@heliuslabs/spr/keypair';
import { fetchUserRecord } from '@heliuslabs/spr/wallet';
import type { PublicKey } from '@solana/web3.js';
import { WasmFactory, hasWasmSimd } from '@lightprotocol/hasher.rs';
import sisdWasmUrl from '../node_modules/@lightprotocol/hasher.rs/dist/light_wasm_hasher_bg.wasm?url';
import simdWasmUrl from '../node_modules/@lightprotocol/hasher.rs/dist/hasher_wasm_simd_bg.wasm?url';

type MessageSigner = { publicKey: PublicKey; signMessage(message: Uint8Array, display?: string): Promise<Uint8Array | { signature: Uint8Array }> };

/** Read only. Every visit derives keys from a wallet-approved message; no secret is persisted. */
export async function readPrivateBalance(provider: MessageSigner, rpcUrl: string) {
  const owner = provider.publicKey.toBase58() as Address;
  const signed = await provider.signMessage(ed25519DerivationMessage(provider.publicKey.toBytes() as Bytes32), 'utf8');
  const derivationSeed = signed instanceof Uint8Array ? signed : signed.signature;
  if (!(derivationSeed instanceof Uint8Array) || derivationSeed.length !== 64) throw new Error('Wallet did not return a valid privacy key signature.');
  let keys: LocalKeys | undefined;
  try {
    if (hasWasmSimd()) await WasmFactory.loadModule({ simd: true, wasm: { simd: simdWasmUrl } });
    else await WasmFactory.loadModule({ simd: false, wasm: { sisd: sisdWasmUrl } });
    const client = await createSprClient({
      solanaRpcUrl: rpcUrl,
      indexerUrl: 'https://d34xe1hqb2ibg2.cloudfront.net',
      proverUrl: 'https://dd73hh473h6ha.cloudfront.net',
      proverTee: SignedTeePolicy.forNetwork('devnet'),
    });
    keys = LocalKeys.fromDerivationSeed({ solanaPublicKey: owner, derivationSeed }, client.proofService);
    const record = await fetchUserRecord({ rpc: client, owner });
    if (!record) return { registered: false, lamports: 0n, transactions: 0 };
    const wallet = new Wallet({ identity: keys.address() });
    await syncWallet({ client, wallet, keys });
    const balance = wallet.balance(SOL_MINT);
    return { registered: true, lamports: balance.amount, transactions: balance.utxos.length };
  } finally {
    derivationSeed.fill(0);
    keys?.destroy();
  }
}
