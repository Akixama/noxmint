import { Connection, Keypair, PublicKey, sendAndConfirmTransaction } from '@solana/web3.js';
import { DynamicBondingCurveClient, FEE_DENOMINATOR, MigrationOption, TokenAuthorityOption } from '@meteora-ag/dynamic-bonding-curve-sdk';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { buildNoxmintCurve, FEE_TIERS } from './curve-preset.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const localDir = join(root, '.local');
const operatorPath = join(localDir, 'devnet-operator.json');
const configsPath = join(root, 'public', 'devnet-configs.json');
const rpcUrl = process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com';
const connection = new Connection(rpcUrl, 'confirmed');
const client = new DynamicBondingCurveClient(connection, 'confirmed');
const quoteMint = new PublicKey('So11111111111111111111111111111111111111112');
const deploy = process.argv.includes('--deploy');
const DEVNET_GENESIS_HASH = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const EXPECTED_SUPPLY = '1000000000000000';

function assertConfig(config, fee, creatorShare, curve) {
  const expected = buildNoxmintCurve(fee, curve);
  if (!config) throw new Error(`${fee}% config is absent on devnet.`);
  const numerator = Math.round(fee * FEE_DENOMINATOR / 100);
  if (!config.poolFees.baseFee.cliffFeeNumerator.eqn(numerator) || config.poolFees.baseFee.firstFactor !== 0) throw new Error(`${fee}% config has unexpected curve fees.`);
  if (config.migratedPoolFeeBps !== fee * 100 || config.migrationOption !== MigrationOption.MET_DAMM_V2) throw new Error(`${fee}% config has unexpected graduation terms.`);
  if (config.tokenUpdateAuthority !== TokenAuthorityOption.Immutable || config.fixedTokenSupplyFlag !== 1) throw new Error(`${fee}% config does not have immutable fixed supply.`);
  if (config.preMigrationTokenSupply.toString() !== EXPECTED_SUPPLY || config.postMigrationTokenSupply.toString() !== EXPECTED_SUPPLY) throw new Error(`${fee}% config has unexpected supply.`);
  if (config.migrationQuoteThreshold.toString() !== expected.migrationQuoteThreshold.toString()) throw new Error(`${fee}% ${curve} config has unexpected graduation threshold.`);
  if (config.curve[0]?.sqrtPrice.toString() !== expected.curve[0].sqrtPrice.toString() || config.curve[0]?.liquidity.toString() !== expected.curve[0].liquidity.toString()) throw new Error(`${fee}% ${curve} config has an unexpected curve.`);
  if (config.partnerLiquidityPercentage !== 0 || config.creatorLiquidityPercentage !== 0 || config.partnerPermanentLockedLiquidityPercentage !== 100 - creatorShare || config.creatorPermanentLockedLiquidityPercentage !== creatorShare) throw new Error(`${fee}% config does not permanently lock liquidity in the expected split.`);
  if (!config.quoteMint.equals(quoteMint) || config.creatorTradingFeePercentage !== creatorShare) throw new Error(`${fee}% config has unexpected quote mint or creator fee split.`);
}

async function loadOperator() {
  let raw;
  try { raw = await readFile(operatorPath, 'utf8'); }
  catch (error) {
    if (error?.code !== 'ENOENT') throw error;
    const operator = Keypair.generate();
    if (deploy) {
      await mkdir(localDir, { recursive: true });
      await writeFile(operatorPath, JSON.stringify([...operator.secretKey]), { flag: 'wx' });
    }
    return operator;
  }
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw)));
}

async function main() {
  if (new URL(rpcUrl).protocol !== 'https:') throw new Error('A secure devnet RPC URL is required.');
  if (await connection.getGenesisHash() !== DEVNET_GENESIS_HASH) throw new Error('This setup script only accepts a Solana devnet RPC.');
  const operator = await loadOperator();
  console.log(`Network: devnet`);
  console.log(`Operator public key: ${operator.publicKey.toBase58()}`);
  const existing = await readFile(configsPath, 'utf8').then(JSON.parse).catch(() => ({}));
  const onPump = existing.curve === 'pump';
  const result = {
    network: 'devnet', rpcUrl: 'configured outside this file', operator: operator.publicKey.toBase58(),
    creatorFeeShare: 80, curve: 'pump',
    configs: onPump ? existing.configs || {} : {},
    earlyConfigs: onPump ? existing.earlyConfigs || {} : existing.configs || {},
    legacyConfigs: existing.legacyConfigs || {},
  };
  if (deploy) {
    const balance = await connection.getBalance(operator.publicKey);
    if (balance < 300_000_000) throw new Error(`Operator has ${(balance / 1e9).toFixed(4)} devnet SOL. Fund ${operator.publicKey.toBase58()} with at least 0.3 devnet SOL, then rerun.`);
  }
  for (const fee of FEE_TIERS) {
    const old = result.legacyConfigs[String(fee)];
    if (old) assertConfig(await client.state.getPoolConfig(old), fee, 30, 'small');
    const early = result.earlyConfigs[String(fee)];
    if (early) assertConfig(await client.state.getPoolConfig(early), fee, 80, 'small');
    const known = result.configs[String(fee)];
    if (known) {
      const onChain = await client.state.getPoolConfig(known);
      assertConfig(onChain, fee, 80, 'pump');
      console.log(`${fee}% pump curve verified on chain: ${known}`);
      continue;
    }
    const config = Keypair.generate();
    const params = buildNoxmintCurve(fee, 'pump');
    const transaction = await client.partner.createConfig2({
      payer: operator.publicKey,
      config: config.publicKey,
      feeClaimer: operator.publicKey,
      leftoverReceiver: operator.publicKey,
      quoteMint,
      ...params,
      transferFeeParameters: null,
    });
    console.log(`${fee}% config transaction built: ${transaction.instructions.length} instructions, ${config.publicKey.toBase58()}`);
    if (!deploy) continue;
    const signature = await sendAndConfirmTransaction(connection, transaction, [operator, config], { commitment: 'confirmed' });
    const onChain = await client.state.getPoolConfig(config.publicKey);
    assertConfig(onChain, fee, 80, 'pump');
    result.configs[String(fee)] = config.publicKey.toBase58();
    await mkdir(dirname(configsPath), { recursive: true });
    await writeFile(configsPath, `${JSON.stringify(result, null, 2)}\n`);
    console.log(`${fee}% deployed and verified: ${signature}`);
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
