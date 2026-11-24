import BN from 'bn.js';
import { Connection, Keypair, PublicKey, sendAndConfirmTransaction } from '@solana/web3.js';
import { DynamicBondingCurveClient, SwapMode, getCurrentPoint } from '@meteora-ag/dynamic-bonding-curve-sdk';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const side = process.argv.find((arg) => arg.startsWith('--side='))?.slice(7);
const execute = process.argv.includes('--execute');
const rpcUrl = process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com';
const devnetGenesis = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const receiptPath = join(root, '.local', 'smoke-launch.json');
const tradesPath = join(root, '.local', 'smoke-trades.json');

async function tokenBalance(connection, owner, mint) {
  const accounts = await connection.getTokenAccountsByOwner(owner, { mint });
  return accounts.value.reduce((sum, item) => sum + item.account.data.readBigUInt64LE(64), 0n);
}

async function main() {
  if (side !== 'buy' && side !== 'sell') throw new Error('Pass --side=buy or --side=sell.');
  if (new URL(rpcUrl).protocol !== 'https:') throw new Error('A secure devnet RPC is required.');
  const connection = new Connection(rpcUrl, 'confirmed');
  if (await connection.getGenesisHash() !== devnetGenesis) throw new Error('RPC is not Solana devnet.');
  const operator = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(join(root, '.local', 'devnet-operator.json'), 'utf8'))));
  const launch = JSON.parse(await readFile(receiptPath, 'utf8'));
  if (launch.network !== 'devnet') throw new Error('Smoke launch receipt is not for devnet.');
  const saved = await readFile(tradesPath, 'utf8').then(JSON.parse).catch((error) => { if (error.code === 'ENOENT') return {}; throw error; });
  if (saved[side]) { console.log(`${side} already confirmed: ${saved[side].signature}`); return; }
  const client = new DynamicBondingCurveClient(connection, 'confirmed');
  const poolKey = new PublicKey(launch.pool);
  const pool = await client.state.getPool(poolKey);
  if (!pool || pool.poolState.baseMint.toBase58() !== launch.mint || pool.poolState.config.toBase58() !== launch.config || pool.poolState.isMigrated !== 0) throw new Error('Smoke pool is absent, changed, or graduated.');
  const config = await client.state.getPoolConfig(new PublicKey(launch.config));
  if (!config || config.poolFees.baseFee.cliffFeeNumerator.toString() !== '30000000') throw new Error('Smoke pool does not use the verified 3% config.');
  const mint = new PublicKey(launch.mint);
  const beforeTokens = await tokenBalance(connection, operator.publicKey, mint);
  const amountIn = side === 'buy' ? new BN('10000000') : new BN('100000000000'); // 0.01 SOL or 100,000 tokens
  if (side === 'sell' && beforeTokens < BigInt(amountIn.toString())) throw new Error('Operator needs at least 100,000 test tokens before selling.');
  const swapBaseForQuote = side === 'sell';
  const swapMode = side === 'buy' ? SwapMode.PartialFill : SwapMode.ExactIn;
  const quote = client.pool.swapQuote2({
    virtualPool: pool,
    config,
    swapBaseForQuote,
    amountIn,
    slippageBps: 100,
    hasReferral: false,
    eligibleForFirstSwapWithMinFee: false,
    currentPoint: await getCurrentPoint(connection, config.activationType),
    swapMode,
  });
  if (!quote.minimumAmountOut || quote.minimumAmountOut.isZero()) throw new Error('Trade quote has no usable output.');
  const transaction = await client.pool.swap2({
    owner: operator.publicKey,
    payer: operator.publicKey,
    pool: poolKey,
    swapBaseForQuote,
    referralTokenAccount: null,
    swapMode,
    amountIn,
    minimumAmountOut: quote.minimumAmountOut,
  });
  const { blockhash } = await connection.getLatestBlockhash('confirmed');
  transaction.recentBlockhash = blockhash;
  transaction.feePayer = operator.publicKey;
  transaction.sign(operator);
  const simulation = await connection.simulateTransaction(transaction);
  if (simulation.value.err) throw new Error(`${side} simulation failed: ${JSON.stringify(simulation.value.err)}\n${simulation.value.logs?.join('\n') || ''}`);
  console.log(`${side} simulation passed. Input raw: ${amountIn}; minimum output raw: ${quote.minimumAmountOut}.`);
  if (!execute) { console.log('Preflight only. Pass --execute to submit this devnet swap.'); return; }
  const signature = await sendAndConfirmTransaction(connection, transaction, [operator], { commitment: 'confirmed' });
  const afterTokens = await tokenBalance(connection, operator.publicKey, mint);
  if (side === 'buy' && afterTokens <= beforeTokens) throw new Error(`Buy ${signature} confirmed, but token balance did not rise. Inspect on chain before retrying.`);
  if (side === 'sell' && afterTokens >= beforeTokens) throw new Error(`Sell ${signature} confirmed, but token balance did not fall. Inspect on chain before retrying.`);
  saved[side] = { signature, inputRaw: amountIn.toString(), beforeTokens: beforeTokens.toString(), afterTokens: afterTokens.toString() };
  await writeFile(tradesPath, `${JSON.stringify(saved, null, 2)}\n`);
  console.log(`${side} confirmed: ${signature}`);
  console.log(`Operator token balance: ${beforeTokens} → ${afterTokens}`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
