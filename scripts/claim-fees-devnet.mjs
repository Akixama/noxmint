// Sweep Noxmint's fee share on devnet with the fee claimer key: the partner share of every curve's
// trading fees and the fees on the fee claimer's locked DAMM v2 LP positions.
// Reads and prints by default; add --execute to simulate, sign and send each claim.
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Connection, Keypair } from '@solana/web3.js';
import { buildPartnerClaims, scanPartnerFees } from '../src/partner-fees.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const execute = process.argv.includes('--execute');
const devnetGenesis = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const rpcUrl = process.env.SOLANA_RPC_URL || (await readFile(join(root, '.local', 'helius-rpc-url.txt'), 'utf8').catch(() => 'https://api.devnet.solana.com')).trim();
if (new URL(rpcUrl).protocol !== 'https:') throw new Error('A secure devnet RPC is required.');
const connection = new Connection(rpcUrl, 'confirmed');
if (await connection.getGenesisHash() !== devnetGenesis) throw new Error('RPC is not Solana devnet.');
const published = JSON.parse(await readFile(join(root, 'public', 'devnet-configs.json'), 'utf8'));
const operator = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(join(root, '.local', 'devnet-operator.json'), 'utf8'))));
const claimer = operator.publicKey.toBase58();

const scan = await scanPartnerFees(connection, published, claimer);
if (scan.mismatched.length) console.log(`Skipped ${scan.mismatched.length} config(s) whose fee claimer is not ${claimer}.`);
const curveSol = scan.curve.reduce((s, c) => s + c.sol, 0);
const lpSol = scan.lp.reduce((s, c) => s + c.sol, 0);
console.log(`Fee claimer ${claimer}`);
console.log(`Curve pools: ${scan.curve.length}, unclaimed ${curveSol.toFixed(6)} SOL`);
for (const c of scan.curve.filter((c) => c.sol > 0)) console.log(`  ${c.pool}  ${c.sol.toFixed(6)} SOL`);
console.log(`LP positions: ${scan.lp.length}, unclaimed ${lpSol.toFixed(6)} SOL + ${scan.lp.reduce((s, c) => s + c.tokens, 0).toFixed(2)} tokens`);
for (const p of scan.lp.filter((p) => p.sol > 0 || p.tokens > 0)) console.log(`  ${p.position}  ${p.sol.toFixed(6)} SOL + ${p.tokens.toFixed(2)} tokens`);

const claims = await buildPartnerClaims(connection, scan, claimer);
if (!claims.length) { console.log('Nothing to claim.'); process.exit(0); }
const before = await connection.getBalance(operator.publicKey);
for (const claim of claims) {
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('confirmed');
  claim.tx.recentBlockhash = blockhash;
  claim.tx.feePayer = operator.publicKey;
  claim.tx.sign(operator);
  const simulation = await connection.simulateTransaction(claim.tx);
  if (simulation.value.err) throw new Error(`${claim.label} simulation failed: ${JSON.stringify(simulation.value.err)}`);
  console.log(`${claim.label}: simulation passed for ${claim.sol.toFixed(6)} SOL`);
  if (!execute) continue;
  const signature = await connection.sendRawTransaction(claim.tx.serialize());
  const confirmation = await connection.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, 'confirmed');
  if (confirmation.value.err) throw new Error(`${claim.label} failed: ${JSON.stringify(confirmation.value.err)}`);
  console.log(`${claim.label}: claimed in ${signature}`);
}
if (!execute) console.log('Read and simulate only. Add --execute to send the claims.');
else console.log(`Fee claimer balance change: ${((await connection.getBalance(operator.publicKey) - before) / 1e9).toFixed(6)} SOL (after network fees).`);
