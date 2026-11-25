// Devnet smoke test for Privacy Rings, using the isolated test operator.
// It follows the browser path: sign the derivation message, derive keys, then
// register, deposit SOL and NOXTEST, send privately, and withdraw.
// Without --execute it only reads registration and balances.
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Connection, PublicKey } from '@solana/web3.js';
import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import { createKeyPairSignerFromPrivateKeyBytes, getBase64EncodedWireTransaction, getSignatureFromTransaction, signTransactionWithSigners } from '@solana/kit';
import {
  LocalKeys, SOL_MINT, Wallet, buildDepositTransaction, buildRegistrationTransaction, buildTransferTransaction,
  buildWithdrawalTransaction, createSprClient, getPrivateTokenBalances, syncWallet,
} from '@heliuslabs/spr';
import { SignedTeePolicy } from '@heliuslabs/spr/client';
import { ed25519DerivationMessage } from '@heliuslabs/spr/keypair';
import { fetchUserRecord } from '@heliuslabs/spr/wallet';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const execute = process.argv.includes('--execute');
// --trace prints each RPC method and gateway path the SDK calls (API key stripped), for the browser proxy allowlist.
if (process.argv.includes('--trace')) {
  const seen = new Set();
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    try {
      const url = new URL(input instanceof URL ? input.href : typeof input === 'string' ? input : input.url);
      let method = '';
      try { const body = JSON.parse(typeof init?.body === 'string' ? init.body : ''); method = [].concat(body).map((c) => c.method).join(','); } catch { /* not JSON-RPC */ }
      const line = `${init?.method || input?.method || 'GET'} ${url.host}${url.pathname.replace(/[1-9A-HJ-NP-Za-km-z]{32,}|[0-9a-f]{40,}/g, ':id')} ${method}`;
      if (!seen.has(line)) { seen.add(line); console.log('trace', line); }
    } catch { /* tracing must never break a request */ }
    return original(input, init);
  };
}
const receiptPath = join(root, '.local', 'smoke-privacy.json');
const devnetGenesis = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const NOXTEST = 'CaaJd7pMLWFfE1QBYDcGaY5toKSVSE6M33XqaUEYedGW';

const rpcUrl = process.env.SOLANA_RPC_URL || (await readFile(join(root, '.local', 'helius-rpc-url.txt'), 'utf8')).trim();
if (new URL(rpcUrl).protocol !== 'https:') throw new Error('A secure devnet RPC is required.');
const connection = new Connection(rpcUrl, 'confirmed');
// Helius serves the indexer and prover behind one /v1/spr gateway with the same API key.
const sprUrl = process.env.SPR_URL || (() => { const u = new URL(rpcUrl); u.pathname = '/v1/spr'; return u.toString(); })();
if (await connection.getGenesisHash() !== devnetGenesis) throw new Error('RPC is not Solana devnet.');

const secret = Uint8Array.from(JSON.parse(await readFile(join(root, '.local', 'devnet-operator.json'), 'utf8')));
const signer = await createKeyPairSignerFromPrivateKeyBytes(secret.slice(0, 32));
secret.fill(0);
const owner = signer.address;
const ownerKey = new PublicKey(owner);

// The same derivation a browser wallet performs with signMessage.
const [signed] = await signer.signMessages([{ content: ed25519DerivationMessage(ownerKey.toBytes()), signatures: {} }]);
const derivationSeed = new Uint8Array(signed[owner]);

const client = await createSprClient({
  solanaRpcUrl: rpcUrl,
  indexerUrl: sprUrl,
  proverUrl: sprUrl,
  proverTee: SignedTeePolicy.forNetwork('devnet'),
});
const keys = LocalKeys.fromDerivationSeed({ solanaPublicKey: owner, derivationSeed }, client.proofService);
derivationSeed.fill(0);
const wallet = new Wallet({ identity: keys.address() });
const receipt = await readFile(receiptPath, 'utf8').then(JSON.parse).catch((e) => { if (e.code === 'ENOENT') return { network: 'devnet', owner, steps: {} }; throw e; });

async function submit(name, transaction) {
  const tx = await signTransactionWithSigners([signer], transaction);
  const signature = getSignatureFromTransaction(tx);
  await client.solanaRpc.sendTransaction(getBase64EncodedWireTransaction(tx), { encoding: 'base64', preflightCommitment: 'confirmed' }).send();
  const slot = await client.confirmTransaction(signature);
  receipt.steps[name] = { signature, slot: String(slot) };
  await writeFile(receiptPath, JSON.stringify(receipt, null, 2));
  console.log(`${name}: ${signature} (slot ${slot})`);
  await syncWallet({ client, wallet, keys, config: { requireSlot: slot } });
}

function show(label) {
  const rows = getPrivateTokenBalances(wallet).map((b) => `${b.mint === SOL_MINT ? 'SOL' : b.mint}: ${b.amount}`);
  console.log(`${label}: ${rows.length ? rows.join(', ') : 'empty'}`);
}

try {
  const record = await fetchUserRecord({ rpc: client, owner });
  console.log(`Owner ${owner} · registered: ${!!record} · public SOL ${(await connection.getBalance(ownerKey)) / 1e9}`);
  await syncWallet({ client, wallet, keys });
  show('Private balance');
  const tokenAccount = getAssociatedTokenAddressSync(new PublicKey(NOXTEST), ownerKey);
  const publicTokens = await connection.getTokenAccountBalance(tokenAccount).then((r) => BigInt(r.value.amount)).catch(() => 0n);
  console.log(`Public NOXTEST (raw): ${publicTokens}`);
  if (process.argv.includes('--trace')) await buildWithdrawalTransaction({ client, wallet, keys, feePayer: owner, recipient: owner, amount: 1_000_000n });
  if (!execute) { console.log('Read only. Add --execute to run the devnet flow.'); process.exit(0); }

  const done = (name) => !!receipt.steps[name];
  if (!done('register')) {
    const tx = await buildRegistrationTransaction({ client, owner, address: keys.address() });
    if (tx) await submit('register', tx); else { receipt.steps.register = { already: true }; console.log('register: already registered'); }
  }
  if (!done('depositSol')) await submit('depositSol', await buildDepositTransaction({ client, feePayer: owner, recipient: keys.address(), amount: 20_000_000n }));
  if (!done('depositToken') && publicTokens >= 1_000_000_000n) {
    await submit('depositToken', await buildDepositTransaction({ client, feePayer: owner, recipient: keys.address(), asset: NOXTEST, splTokenAccount: tokenAccount.toBase58(), amount: 1_000_000_000n }));
  } else if (!done('depositToken')) console.log('depositToken: skipped, operator holds fewer than 1,000 NOXTEST');
  if (!done('transferSol')) await submit('transferSol', await buildTransferTransaction({ client, wallet, keys, feePayer: owner, recipient: owner, amount: 2_000_000n }));
  if (!done('withdrawSol')) await submit('withdrawSol', await buildWithdrawalTransaction({ client, wallet, keys, feePayer: owner, recipient: owner, amount: 5_000_000n }));
  if (!done('withdrawToken') && done('depositToken')) await submit('withdrawToken', await buildWithdrawalTransaction({ client, wallet, keys, feePayer: owner, recipient: owner, asset: NOXTEST, amount: 400_000_000n }));
  // With SPR_URL pointing at the site, one more withdrawal checks the site's proxies end to end.
  if (process.env.SPR_URL && !done('withdrawViaSite')) await submit('withdrawViaSite', await buildWithdrawalTransaction({ client, wallet, keys, feePayer: owner, recipient: owner, amount: 1_000_000n }));
  show('Private balance after');
} finally {
  keys.destroy();
}
