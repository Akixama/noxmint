import BN from 'bn.js';
import { Connection, Keypair, PublicKey, sendAndConfirmTransaction } from '@solana/web3.js';
import { DAMM_V2_MIGRATION_FEE_ADDRESS, DAMM_V2_PROGRAM_ID, DynamicBondingCurveClient, MigrationFeeOption, SwapMode, deriveDammV2PoolAddress, getCurrentPoint } from '@meteora-ag/dynamic-bonding-curve-sdk';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const rpcUrl = process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com';
const execute = process.argv.includes('--execute');
const receiptPath = join(root, '.local', 'smoke-launch.json');
const graduationPath = join(root, '.local', 'smoke-graduation.json');
const devnetGenesis = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const amountIn = new BN('11000000000'); // Cap the attempted buy at 11 devnet SOL.

async function simulate(connection, transaction, signers, label) {
  transaction.recentBlockhash = (await connection.getLatestBlockhash('confirmed')).blockhash;
  transaction.feePayer = signers[0].publicKey;
  transaction.sign(...signers);
  const result = await connection.simulateTransaction(transaction);
  if (result.value.err) throw new Error(`${label} simulation failed: ${JSON.stringify(result.value.err)}\n${result.value.logs?.join('\n') || ''}`);
  console.log(`${label} simulation passed.`);
}

async function main() {
  if (new URL(rpcUrl).protocol !== 'https:') throw new Error('A secure devnet RPC is required.');
  const connection = new Connection(rpcUrl, 'confirmed');
  if (await connection.getGenesisHash() !== devnetGenesis) throw new Error('RPC is not Solana devnet.');
  const operator = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(join(root, '.local', 'devnet-operator.json'), 'utf8'))));
  const launch = JSON.parse(await readFile(receiptPath, 'utf8'));
  if (launch.network !== 'devnet') throw new Error('Smoke launch receipt is not for devnet.');
  const saved = await readFile(graduationPath, 'utf8').then(JSON.parse).catch((error) => { if (error.code === 'ENOENT') return {}; throw error; });
  const client = new DynamicBondingCurveClient(connection, 'confirmed');
  const poolKey = new PublicKey(launch.pool);
  const config = await client.state.getPoolConfig(new PublicKey(launch.config));
  let pool = await client.state.getPool(poolKey);
  if (!config || !pool || pool.poolState.config.toBase58() !== launch.config || pool.poolState.baseMint.toBase58() !== launch.mint || config.migrationQuoteThreshold.toString() !== '10000000000' || config.migrationFeeOption !== MigrationFeeOption.Customizable) throw new Error('Smoke pool or 10 SOL graduation config failed verification.');
  const threshold = config.migrationQuoteThreshold;
  if (pool.poolState.quoteReserve.lt(threshold)) {
    if (saved.buySignature) throw new Error('Saved graduation buy exists but the pool has not reached threshold. Inspect it before retrying.');
    if (await connection.getBalance(operator.publicKey) < Number(amountIn.toString()) + 100_000_000) throw new Error('Operator needs 11 SOL plus a 0.1 SOL fee and rent reserve.');
    const quote = client.pool.swapQuote2({ virtualPool: pool, config, swapBaseForQuote: false, amountIn, slippageBps: 500, hasReferral: false, eligibleForFirstSwapWithMinFee: false, currentPoint: await getCurrentPoint(connection, config.activationType), swapMode: SwapMode.PartialFill });
    if (!quote.minimumAmountOut || quote.minimumAmountOut.isZero()) throw new Error('Graduation buy quote has no usable output.');
    console.log(`Graduation quote minimum output: ${quote.minimumAmountOut.toString()} base units.`);
    const transaction = await client.pool.swap2({ owner: operator.publicKey, payer: operator.publicKey, pool: poolKey, swapBaseForQuote: false, referralTokenAccount: null, swapMode: SwapMode.PartialFill, amountIn, minimumAmountOut: quote.minimumAmountOut });
    await simulate(connection, transaction, [operator], 'Graduation buy');
    if (!execute) { console.log('Preflight only. Pass --execute to buy on devnet.'); return; }
    const signature = await sendAndConfirmTransaction(connection, transaction, [operator], { commitment: 'confirmed' });
    pool = await client.state.getPool(poolKey);
    if (!pool) throw new Error(`Buy ${signature} confirmed, but the pool could not be read. Inspect it before retrying.`);
    saved.buySignature = signature;
    saved.quoteReserveAfterBuy = pool.poolState.quoteReserve.toString();
    await writeFile(graduationPath, `${JSON.stringify(saved, null, 2)}\n`);
    console.log(`Graduation buy confirmed: ${signature}; quote reserve: ${saved.quoteReserveAfterBuy}`);
    if (pool.poolState.quoteReserve.lt(threshold)) throw new Error('Buy confirmed but did not reach the 10 SOL threshold. Inspect the receipt before another buy.');
  }
  if (pool.poolState.isMigrated !== 0) { console.log(`Pool already migrated. Recorded transaction: ${saved.migrationSignature || 'not saved'}`); return; }
  const dammConfig = DAMM_V2_MIGRATION_FEE_ADDRESS[MigrationFeeOption.Customizable];
  if (!dammConfig) throw new Error('Meteora SDK has no customizable DAMM v2 migration fee config.');
  const migration = await client.migration.migrateToDammV2({ payer: operator.publicKey, pool: poolKey, dammConfig });
  const signers = [operator, migration.firstPositionNftKeypair, migration.secondPositionNftKeypair];
  await simulate(connection, migration.transaction, signers, 'DAMM v2 migration');
  if (!execute) { console.log('Preflight only. Pass --execute to migrate on devnet.'); return; }
  const signature = await sendAndConfirmTransaction(connection, migration.transaction, signers, { commitment: 'confirmed' });
  pool = await client.state.getPool(poolKey);
  if (!pool) throw new Error(`Migration ${signature} confirmed, but the pool could not be read. Inspect on chain before retrying.`);
  const dammPool = deriveDammV2PoolAddress(dammConfig, config.quoteMint, pool.poolState.baseMint);
  const migratedAccount = await connection.getAccountInfo(dammPool);
  if (pool.poolState.isMigrated === 0 || !migratedAccount?.owner.equals(DAMM_V2_PROGRAM_ID)) throw new Error(`Migration ${signature} confirmed, but DAMM v2 pool verification failed. Inspect on chain before retrying.`);
  saved.migrationSignature = signature;
  saved.dammPool = dammPool.toBase58();
  await writeFile(graduationPath, `${JSON.stringify(saved, null, 2)}\n`);
  console.log(`DAMM v2 migration verified: ${signature}; pool: ${saved.dammPool}`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
