import { Connection, Keypair, PublicKey, sendAndConfirmTransaction } from '@solana/web3.js';
import { DynamicBondingCurveClient, deriveDbcPoolAddress } from '@meteora-ag/dynamic-bonding-curve-sdk';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const rpcUrl = process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com';
const metadataUri = process.env.NOXMINT_SMOKE_METADATA_URI;
const execute = process.argv.includes('--execute');
const configPath = join(root, 'public', 'devnet-configs.json');
const operatorPath = join(root, '.local', 'devnet-operator.json');
const receiptPath = join(root, '.local', 'smoke-launch.json');
const quoteMint = new PublicKey('So11111111111111111111111111111111111111112');
const devnetGenesis = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';

async function readMetadata(uri) {
  if (!uri || new URL(uri).protocol !== 'https:') throw new Error('Set NOXMINT_SMOKE_METADATA_URI to a public HTTPS metadata JSON URL.');
  const response = await fetch(uri, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`Metadata URL returned ${response.status}.`);
  const metadata = await response.json();
  const { name, symbol, description, image } = metadata;
  if (typeof name !== 'string' || new TextEncoder().encode(name).length > 32 || !name.trim()) throw new Error('Metadata name must be 1–32 UTF-8 bytes.');
  if (typeof symbol !== 'string' || !/^[A-Z0-9]{1,10}$/.test(symbol)) throw new Error('Metadata symbol must be 1–10 uppercase letters or digits.');
  if (typeof description !== 'string' || !description.trim()) throw new Error('Metadata needs a description.');
  if (typeof image !== 'string' || new URL(image).protocol !== 'https:') throw new Error('Metadata image must have a public HTTPS URL.');
  const imageResponse = await fetch(image, { method: 'HEAD', signal: AbortSignal.timeout(15_000) });
  if (!imageResponse.ok) throw new Error(`Metadata image returned ${imageResponse.status}.`);
  return { name, symbol };
}

async function main() {
  const metadata = await readMetadata(metadataUri);
  if (new URL(rpcUrl).protocol !== 'https:') throw new Error('A secure Solana devnet RPC is required.');
  const connection = new Connection(rpcUrl, 'confirmed');
  if (await connection.getGenesisHash() !== devnetGenesis) throw new Error('RPC is not Solana devnet.');
  const operator = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(operatorPath, 'utf8'))));
  const published = JSON.parse(await readFile(configPath, 'utf8'));
  if (published.network !== 'devnet' || published.operator !== operator.publicKey.toBase58()) throw new Error('Devnet config file does not match the operator.');
  const configAddress = published.configs?.['3'];
  if (!configAddress) throw new Error('The 3% config is not deployed.');
  const client = new DynamicBondingCurveClient(connection, 'confirmed');
  const config = await client.state.getPoolConfig(configAddress);
  if (!config || !config.quoteMint.equals(quoteMint) || config.poolFees.baseFee.cliffFeeNumerator.toString() !== '30000000' || config.migrationQuoteThreshold.toString() !== '10000000000') throw new Error('The 3% config failed its smoke-test checks.');
  const prior = await readFile(receiptPath, 'utf8').then(JSON.parse).catch((error) => { if (error.code === 'ENOENT') return null; throw error; });
  if (prior) {
    if (prior.metadataUri !== metadataUri || prior.config !== configAddress) throw new Error('An existing smoke launch used different metadata or config. Inspect its receipt before changing the test.');
    const pool = await client.state.getPool(new PublicKey(prior.pool));
    if (!pool || pool.poolState.baseMint.toBase58() !== prior.mint) throw new Error('Saved smoke-launch receipt does not match the on-chain pool.');
    console.log(`Existing smoke pool verified: ${prior.pool}`);
    console.log(`Mint: ${prior.mint}`);
    console.log(`Transaction: ${prior.signature}`);
    return;
  }
  const mint = Keypair.generate();
  const transaction = await client.creator.createPool({
    baseMint: mint.publicKey,
    config: new PublicKey(configAddress),
    name: metadata.name,
    symbol: metadata.symbol,
    uri: metadataUri,
    payer: operator.publicKey,
    poolCreator: operator.publicKey,
  });
  const { blockhash } = await connection.getLatestBlockhash('confirmed');
  transaction.recentBlockhash = blockhash;
  transaction.feePayer = operator.publicKey;
  transaction.sign(operator, mint);
  const simulation = await connection.simulateTransaction(transaction);
  if (simulation.value.err) throw new Error(`Launch simulation failed: ${JSON.stringify(simulation.value.err)}`);
  console.log(`Launch simulation passed for ${metadata.name} (${metadata.symbol}).`);
  if (!execute) { console.log('Preflight only. Pass --execute to create the devnet pool.'); return; }
  const signature = await sendAndConfirmTransaction(connection, transaction, [operator, mint], { commitment: 'confirmed' });
  const poolAddress = deriveDbcPoolAddress(quoteMint, mint.publicKey, new PublicKey(configAddress));
  const pool = await client.state.getPool(poolAddress);
  if (!pool || !pool.poolState.baseMint.equals(mint.publicKey) || !pool.poolState.config.equals(new PublicKey(configAddress))) throw new Error(`Transaction ${signature} confirmed, but pool verification failed. Inspect the chain before retrying.`);
  const receipt = { network: 'devnet', metadataUri, mint: mint.publicKey.toBase58(), pool: poolAddress.toBase58(), config: configAddress, signature };
  await writeFile(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`, { flag: 'wx' });
  console.log(`Devnet smoke pool verified: ${receipt.pool}`);
  console.log(`Mint: ${receipt.mint}`);
  console.log(`Transaction: ${receipt.signature}`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
