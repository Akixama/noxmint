// Deploy Noxmint's three curve configs (2%, 3%, 4%) on Solana mainnet.
// The deployer key in .local/mainnet-deployer.json only pays rent and network fees; every fee the
// configs earn goes to --fee-claimer, which should be the owner's own wallet (ideally hardware or multisig).
//   SOLANA_RPC_URL=<mainnet https RPC> node scripts/setup-mainnet.mjs --fee-claimer=<address>            build + simulate
//   SOLANA_RPC_URL=<mainnet https RPC> node scripts/setup-mainnet.mjs --fee-claimer=<address> --deploy   send
import { Connection, Keypair, PublicKey, sendAndConfirmTransaction } from '@solana/web3.js';
import { DynamicBondingCurveClient, FEE_DENOMINATOR, MigrationOption, TokenAuthorityOption } from '@meteora-ag/dynamic-bonding-curve-sdk';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildNoxmintCurve, FEE_TIERS } from './curve-preset.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const deployerPath = join(root, '.local', 'mainnet-deployer.json');
const configsPath = join(root, 'public', 'mainnet-configs.json');
const MAINNET_GENESIS = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const WSOL = new PublicKey('So11111111111111111111111111111111111111112');
const deploy = process.argv.includes('--deploy');
const claimerArg = process.argv.find((a) => a.startsWith('--fee-claimer='))?.slice('--fee-claimer='.length);

async function loadDeployer() {
  try { return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(deployerPath, 'utf8')))); }
  catch (error) {
    if (error?.code !== 'ENOENT') throw error;
    const kp = Keypair.generate();
    await mkdir(dirname(deployerPath), { recursive: true });
    await writeFile(deployerPath, JSON.stringify([...kp.secretKey]), { flag: 'wx' });
    return kp;
  }
}

function verify(config, fee, claimer) {
  const expected = buildNoxmintCurve(fee, 'pump');
  const checks = [
    [config.poolFees.baseFee.cliffFeeNumerator.eqn(Math.round(fee * FEE_DENOMINATOR / 100)), 'fee'],
    [config.migratedPoolFeeBps === fee * 100 && config.migrationOption === MigrationOption.MET_DAMM_V2, 'graduation terms'],
    [config.tokenUpdateAuthority === TokenAuthorityOption.Immutable && config.fixedTokenSupplyFlag === 1, 'fixed supply'],
    [config.migrationQuoteThreshold.toString() === expected.migrationQuoteThreshold.toString(), 'threshold'],
    [config.curve[0]?.sqrtPrice.toString() === expected.curve[0].sqrtPrice.toString(), 'curve'],
    [config.partnerPermanentLockedLiquidityPercentage === 20 && config.creatorPermanentLockedLiquidityPercentage === 80, 'locked liquidity'],
    [config.creatorTradingFeePercentage === 80 && config.quoteMint.equals(WSOL), 'fee split'],
    [config.feeClaimer.equals(claimer), 'fee claimer'],
  ];
  const failed = checks.filter(([ok]) => !ok).map(([, name]) => name);
  if (failed.length) throw new Error(`${fee}% mainnet config failed: ${failed.join(', ')}`);
}

const deployer = await loadDeployer();
console.log(`Deployer (pays rent only): ${deployer.publicKey.toBase58()}`);
if (!claimerArg) { console.log('Pass --fee-claimer=<your wallet address> to continue.'); process.exit(0); }
const claimer = new PublicKey(claimerArg);
const rpcUrl = process.env.SOLANA_RPC_URL;
if (!rpcUrl || new URL(rpcUrl).protocol !== 'https:') throw new Error('Set SOLANA_RPC_URL to a secure mainnet RPC.');
const connection = new Connection(rpcUrl, 'confirmed');
if (await connection.getGenesisHash() !== MAINNET_GENESIS) throw new Error('SOLANA_RPC_URL is not Solana mainnet.');
const balance = await connection.getBalance(deployer.publicKey);
console.log(`Fee claimer: ${claimer.toBase58()}\nDeployer balance: ${(balance / 1e9).toFixed(4)} SOL`);

const client = new DynamicBondingCurveClient(connection, 'confirmed');
const existing = await readFile(configsPath, 'utf8').then(JSON.parse).catch(() => null);
const result = existing?.operator === claimer.toBase58() ? existing : { network: 'mainnet', rpcUrl: 'configured outside this file', operator: claimer.toBase58(), creatorFeeShare: 80, curve: 'pump', configs: {} };
for (const fee of FEE_TIERS) {
  const known = result.configs[String(fee)];
  if (known) { verify(await client.state.getPoolConfig(known), fee, claimer); console.log(`${fee}% verified: ${known}`); continue; }
  const config = Keypair.generate();
  const tx = await client.partner.createConfig2({ payer: deployer.publicKey, config: config.publicKey, feeClaimer: claimer, leftoverReceiver: claimer, quoteMint: WSOL, ...buildNoxmintCurve(fee, 'pump'), transferFeeParameters: null });
  tx.recentBlockhash = (await connection.getLatestBlockhash('confirmed')).blockhash;
  tx.feePayer = deployer.publicKey;
  tx.sign(deployer, config);
  const sim = await connection.simulateTransaction(tx);
  if (sim.value.err) throw new Error(`${fee}% simulation failed: ${JSON.stringify(sim.value.err)}`);
  console.log(`${fee}% config simulated: ${config.publicKey.toBase58()}`);
  if (!deploy) continue;
  if (balance < 50_000_000) throw new Error('Fund the deployer with at least 0.05 SOL first.');
  const signature = await sendAndConfirmTransaction(connection, tx, [deployer, config], { commitment: 'confirmed' });
  verify(await client.state.getPoolConfig(config.publicKey), fee, claimer);
  result.configs[String(fee)] = config.publicKey.toBase58();
  await writeFile(configsPath, `${JSON.stringify(result, null, 2)}\n`);
  console.log(`${fee}% deployed and verified: ${signature}`);
}
if (!deploy) console.log('Simulated only. Add --deploy to send.');
