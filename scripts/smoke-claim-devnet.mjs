import { Connection, Keypair, PublicKey, sendAndConfirmTransaction } from '@solana/web3.js';
import { DynamicBondingCurveClient } from '@meteora-ag/dynamic-bonding-curve-sdk';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const rpcUrl = process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com';
const execute = process.argv.includes('--execute');
const receiptPath = join(root, '.local', 'smoke-launch.json');
const claimsPath = join(root, '.local', 'smoke-claims.json');
const devnetGenesis = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';

async function main() {
  if (new URL(rpcUrl).protocol !== 'https:') throw new Error('A secure devnet RPC is required.');
  const connection = new Connection(rpcUrl, 'confirmed');
  if (await connection.getGenesisHash() !== devnetGenesis) throw new Error('RPC is not Solana devnet.');
  const operator = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(join(root, '.local', 'devnet-operator.json'), 'utf8'))));
  const launch = JSON.parse(await readFile(receiptPath, 'utf8'));
  if (launch.network !== 'devnet') throw new Error('Smoke launch receipt is not for devnet.');
  const poolKey = new PublicKey(launch.pool);
  const client = new DynamicBondingCurveClient(connection, 'confirmed');
  const pool = await client.state.getPool(poolKey);
  const config = await client.state.getPoolConfig(new PublicKey(launch.config));
  if (!pool || !config || !pool.poolState.creator.equals(operator.publicKey) || !config.feeClaimer.equals(operator.publicKey)) throw new Error('Operator is not the pool creator and config fee claimer.');
  const claims = await readFile(claimsPath, 'utf8').then(JSON.parse).catch((error) => { if (error.code === 'ENOENT') return {}; throw error; });
  for (const role of ['creator', 'partner']) {
    if (claims[role]) { console.log(`${role} fee claim already confirmed: ${claims[role].signature}`); continue; }
    const before = await client.state.getPoolFeeBreakdown(poolKey);
    const amount = before[role].unclaimedQuoteFee;
    if (amount.isZero()) { console.log(`${role} has no unclaimed quote fee.`); continue; }
    const params = { payer: operator.publicKey, pool: poolKey, maxBaseAmount: before[role].unclaimedBaseFee, maxQuoteAmount: amount, receiver: operator.publicKey };
    const transaction = role === 'creator'
      ? await client.creator.claimCreatorTradingFee({ ...params, creator: operator.publicKey })
      : await client.partner.claimPartnerTradingFee({ ...params, feeClaimer: operator.publicKey });
    transaction.recentBlockhash = (await connection.getLatestBlockhash('confirmed')).blockhash;
    transaction.feePayer = operator.publicKey;
    transaction.sign(operator);
    const simulation = await connection.simulateTransaction(transaction);
    if (simulation.value.err) throw new Error(`${role} claim simulation failed: ${JSON.stringify(simulation.value.err)}\n${simulation.value.logs?.join('\n') || ''}`);
    console.log(`${role} claim simulation passed for ${amount.toString(10)} quote lamports.`);
    if (!execute) continue;
    const signature = await sendAndConfirmTransaction(connection, transaction, [operator], { commitment: 'confirmed' });
    const after = await client.state.getPoolFeeBreakdown(poolKey);
    if (!after[role].unclaimedQuoteFee.lt(amount) || !after[role].claimedQuoteFee.gt(before[role].claimedQuoteFee)) throw new Error(`${role} claim ${signature} confirmed, but fee accounting did not change as expected. Inspect on chain before retrying.`);
    claims[role] = { signature, beforeUnclaimedQuote: amount.toString(10), afterUnclaimedQuote: after[role].unclaimedQuoteFee.toString(10), afterClaimedQuote: after[role].claimedQuoteFee.toString(10) };
    await writeFile(claimsPath, `${JSON.stringify(claims, null, 2)}\n`);
    console.log(`${role} claim confirmed: ${signature}`);
  }
  if (!execute) console.log('Preflight only. Pass --execute to claim on devnet.');
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
