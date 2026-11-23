import { Connection, Keypair, PublicKey, sendAndConfirmTransaction } from '@solana/web3.js';
import { DynamicBondingCurveClient } from '@meteora-ag/dynamic-bonding-curve-sdk';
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

async function loadOperator() {
  try { return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(operatorPath, 'utf8')))); }
  catch {
    const operator = Keypair.generate();
    if (deploy) {
      await mkdir(localDir, { recursive: true });
      await writeFile(operatorPath, JSON.stringify([...operator.secretKey]), { flag: 'wx' });
    }
    return operator;
  }
}

async function main() {
  if (!rpcUrl.includes('devnet')) throw new Error('This setup script only accepts a devnet RPC URL.');
  const operator = await loadOperator();
  console.log(`Network: devnet`);
  console.log(`Operator public key: ${operator.publicKey.toBase58()}`);
  const existing = await readFile(configsPath, 'utf8').then(JSON.parse).catch(() => ({}));
  const result = { network: 'devnet', rpcUrl: 'configured outside this file', operator: operator.publicKey.toBase58(), configs: existing.configs || {} };
  if (deploy) {
    const balance = await connection.getBalance(operator.publicKey);
    if (balance < 300_000_000) throw new Error(`Operator has ${(balance / 1e9).toFixed(4)} devnet SOL. Fund ${operator.publicKey.toBase58()} with at least 0.3 devnet SOL, then rerun.`);
  }
  for (const fee of FEE_TIERS) {
    const known = result.configs[String(fee)];
    if (known) {
      const onChain = await client.state.getPoolConfig(known);
      if (!onChain) throw new Error(`Saved ${fee}% config ${known} is absent on devnet.`);
      console.log(`${fee}% verified on chain: ${known}`);
      continue;
    }
    const config = Keypair.generate();
    const params = buildNoxmintCurve(fee);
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
    if (!onChain) throw new Error(`Config ${config.publicKey.toBase58()} not found after ${signature}`);
    result.configs[String(fee)] = config.publicKey.toBase58();
    await mkdir(dirname(configsPath), { recursive: true });
    await writeFile(configsPath, `${JSON.stringify(result, null, 2)}\n`);
    console.log(`${fee}% deployed and verified: ${signature}`);
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
