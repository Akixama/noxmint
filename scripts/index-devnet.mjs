import { Connection, PublicKey } from '@solana/web3.js';
import { DynamicBondingCurveClient } from '@meteora-ag/dynamic-bonding-curve-sdk';
import { DatabaseSync } from 'node:sqlite';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { get, put } from '@vercel/blob';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const rpcUrl = process.env.SOLANA_RPC_URL || process.env.HELIUS_DEVNET_RPC_URL || 'https://api.devnet.solana.com';
const snapshotPath = join(root, 'public', 'devnet-index.json');
const devnetGenesis = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const maxSignaturesPerPool = 10_000;
const tokenMetadataProgram = new PublicKey('metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s');

function readTokenIdentity(account, mint) {
  if (!account || !account.owner.equals(tokenMetadataProgram) || account.data[0] !== 4 || account.data.length < 73) return null;
  if (!new PublicKey(account.data.subarray(33, 65)).equals(mint)) return null;
  let offset = 65;
  const read = (maximum) => {
    if (offset + 4 > account.data.length) return null;
    const length = account.data.readUInt32LE(offset); offset += 4;
    if (length > maximum || offset + length > account.data.length) return null;
    const value = new TextDecoder().decode(account.data.subarray(offset, offset + length)).replace(/\0+$/, '').trim();
    offset += length;
    return value;
  };
  const name = read(32), symbol = read(10), uri = read(200);
  return name && symbol ? { name, symbol, uri: uri || '' } : null;
}

function tokenAmount(balances, accountIndex, mint) {
  const item = balances?.find((entry) => entry.accountIndex === accountIndex && entry.mint === mint);
  return item ? BigInt(item.uiTokenAmount.amount) : null;
}

function decodeTrade(transaction, pool, programId) {
  if (!transaction?.meta || transaction.meta.err) return null;
  const instructionCount = transaction.meta.logMessages?.filter((log) => /^Program log: Instruction: Swap2?$/.test(log)).length || 0;
  if (instructionCount !== 1) return null;
  const message = transaction.transaction.message;
  const keys = [...message.accountKeys, ...(transaction.meta.loadedAddresses?.writable || []), ...(transaction.meta.loadedAddresses?.readonly || [])].map((key) => key.toBase58());
  const poolIndex = keys.indexOf(pool.publicKey.toBase58());
  const hasPoolSwap = message.instructions.some((instruction) => keys[instruction.programIdIndex] === programId && instruction.accounts.includes(poolIndex));
  if (!hasPoolSwap) return null;
  const baseIndex = keys.indexOf(pool.account.poolState.baseVault.toBase58());
  const quoteIndex = keys.indexOf(pool.account.poolState.quoteVault.toBase58());
  if (baseIndex < 0 || quoteIndex < 0) return null;
  const mint = pool.account.poolState.baseMint.toBase58();
  const wrappedSol = 'So11111111111111111111111111111111111111112';
  const preBase = tokenAmount(transaction.meta.preTokenBalances, baseIndex, mint);
  const postBase = tokenAmount(transaction.meta.postTokenBalances, baseIndex, mint);
  const preQuote = tokenAmount(transaction.meta.preTokenBalances, quoteIndex, wrappedSol);
  const postQuote = tokenAmount(transaction.meta.postTokenBalances, quoteIndex, wrappedSol);
  if ([preBase, postBase, preQuote, postQuote].some((value) => value === null)) return null;
  const baseDelta = postBase - preBase;
  const quoteDelta = postQuote - preQuote;
  if (baseDelta === 0n || quoteDelta === 0n || (baseDelta > 0n) === (quoteDelta > 0n)) return null;
  return {
    side: quoteDelta > 0n ? 'buy' : 'sell',
    baseAmount: (baseDelta < 0n ? -baseDelta : baseDelta).toString(),
    quoteAmount: (quoteDelta < 0n ? -quoteDelta : quoteDelta).toString(),
  };
}

export async function runIndex(options = {}) {
  const localDir = options.stateDir || join(root, '.local');
  const publishBlob = options.publishBlob || process.env.NOXMINT_BLOB_INDEX === '1';
  const databasePath = join(localDir, 'devnet-trades.sqlite');
  if (new URL(rpcUrl).protocol !== 'https:') throw new Error('A secure devnet RPC is required.');
  const connection = new Connection(rpcUrl, 'confirmed');
  if (await connection.getGenesisHash() !== devnetGenesis) throw new Error('RPC is not Solana devnet.');
  const published = JSON.parse(await readFile(join(root, 'public', 'devnet-configs.json'), 'utf8'));
  if (published.network !== 'devnet') throw new Error('Config file is not for devnet.');
  await mkdir(localDir, { recursive: true });
  if (options.stateDir && process.env.BLOB_READ_WRITE_TOKEN) {
    const stored = await get('index/devnet-trades.sqlite', { access: 'public', useCache: false });
    if (stored?.statusCode === 200) await writeFile(databasePath, Buffer.from(await new Response(stored.stream).arrayBuffer()));
  }
  const db = new DatabaseSync(databasePath);
  db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS scanned (pool TEXT NOT NULL, signature TEXT NOT NULL, slot INTEGER NOT NULL, status TEXT NOT NULL, PRIMARY KEY(pool, signature)); CREATE TABLE IF NOT EXISTS trades (pool TEXT NOT NULL, signature TEXT NOT NULL, slot INTEGER NOT NULL, block_time INTEGER, side TEXT NOT NULL, base_amount TEXT NOT NULL, quote_amount TEXT NOT NULL, PRIMARY KEY(pool, signature));');
  const known = db.prepare('SELECT 1 FROM scanned WHERE pool=? AND signature=?');
  const saveScan = db.prepare('INSERT OR IGNORE INTO scanned(pool,signature,slot,status) VALUES(?,?,?,?)');
  const saveTrade = db.prepare('INSERT OR IGNORE INTO trades(pool,signature,slot,block_time,side,base_amount,quote_amount) VALUES(?,?,?,?,?,?,?)');
  const client = new DynamicBondingCurveClient(connection, 'confirmed');
  const pools = [];
  const market = [];
  for (const [configs, creatorShare, curve] of [[published.configs, 80, published.curve || 'small'], [published.earlyConfigs, 80, 'small'], [published.legacyConfigs, 30, 'small']]) for (const fee of [2, 3, 4]) {
    const configAddress = configs?.[String(fee)];
    if (!configAddress) continue;
    const config = await client.state.getPoolConfig(configAddress);
    if (!config || config.poolFees.baseFee.cliffFeeNumerator.toString(10) !== String(fee * 10_000_000) || config.creatorTradingFeePercentage !== creatorShare) throw new Error(`${fee}% config failed on-chain verification.`);
    for (const pool of await client.state.getPoolsByConfig(configAddress)) {
      pools.push(pool);
      const mint = pool.account.poolState.baseMint;
      const [metadataAddress] = PublicKey.findProgramAddressSync([Buffer.from('metadata'), tokenMetadataProgram.toBuffer(), mint.toBuffer()], tokenMetadataProgram);
      const identity = readTokenIdentity(await connection.getAccountInfo(metadataAddress), mint);
      const migrated = pool.account.poolState.isMigrated !== 0;
      const progress = migrated ? 1 : await client.state.getPoolQuoteTokenCurveProgress(pool.publicKey);
      market.push({ mint: mint.toBase58(), name: identity?.name || '', symbol: identity?.symbol || '', pool: pool.publicKey.toBase58(), creator: pool.account.poolState.creator.toBase58(), config: configAddress, fee, creatorFeeShare: creatorShare, curve, progress, migrated, uri: identity?.uri || '' });
    }
  }
  const summaries = [];
  for (const pool of pools) {
    const address = pool.publicKey.toBase58();
    let before;
    let scanned = 0;
    let unavailable = 0;
    let truncated = false;
    while (true) {
      const page = await connection.getSignaturesForAddress(pool.publicKey, { before, limit: 1000 }, 'confirmed');
      if (!page.length) break;
      for (const item of page) {
        if (scanned >= maxSignaturesPerPool) { truncated = true; break; }
        scanned++;
        if (known.get(address, item.signature)) continue;
        const transaction = await connection.getTransaction(item.signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 });
        if (!transaction) { unavailable++; continue; }
        const trade = decodeTrade(transaction, pool, client.program.programId.toBase58());
        const status = trade ? 'trade' : transaction.meta?.logMessages?.some((log) => /^Program log: Instruction: Swap2?$/.test(log)) ? 'ambiguous' : 'other';
        db.exec('BEGIN');
        try {
          if (trade) saveTrade.run(address, item.signature, item.slot, transaction.blockTime, trade.side, trade.baseAmount, trade.quoteAmount);
          saveScan.run(address, item.signature, item.slot, status);
          db.exec('COMMIT');
        } catch (error) { db.exec('ROLLBACK'); throw error; }
      }
      if (truncated || page.length < 1000) break;
      before = page.at(-1).signature;
    }
    const rows = db.prepare('SELECT signature,slot,block_time,side,base_amount,quote_amount FROM trades WHERE pool=? ORDER BY slot DESC, signature DESC').all(address);
    const quoteVolume = rows.reduce((sum, row) => sum + BigInt(row.quote_amount), 0n);
    const baseVolume = rows.reduce((sum, row) => sum + BigInt(row.base_amount), 0n);
    const unresolved = db.prepare("SELECT COUNT(*) AS count FROM scanned WHERE pool=? AND status='ambiguous'").get(address).count;
    summaries.push({ pool: address, mint: pool.account.poolState.baseMint.toBase58(), tradeCount: rows.length, quoteVolumeLamports: quoteVolume.toString(), baseVolumeRaw: baseVolume.toString(), complete: !truncated && unavailable === 0 && unresolved === 0, recentTrades: rows.slice(0, 50).map((row) => ({ signature: row.signature, slot: row.slot, blockTime: row.block_time, side: row.side, baseAmountRaw: row.base_amount, quoteAmountLamports: row.quote_amount })) });
    console.log(`${address}: ${rows.length} swaps, ${quoteVolume} quote lamports, ${unavailable} unavailable and ${unresolved} ambiguous transactions${truncated ? ', history truncated' : ''}`);
  }
  db.close();
  const snapshot = { network: 'devnet', indexedAt: new Date().toISOString(), source: 'confirmed on-chain pool vault deltas', market, pools: summaries };
  const serialized = `${JSON.stringify(snapshot, null, 2)}\n`;
  if (!options.stateDir) {
    await writeFile(snapshotPath, serialized);
    console.log(`Wrote ${snapshotPath}`);
  }
  if (publishBlob) {
    if (!process.env.BLOB_READ_WRITE_TOKEN) throw new Error('Blob store is not configured.');
    const priorDb = await get('index/devnet-trades.sqlite', { access: 'public', useCache: false });
    const priorJson = await get('index/devnet.json', { access: 'public', useCache: false });
    await put('index/devnet-trades.sqlite', await readFile(databasePath), { access: 'public', addRandomSuffix: false, contentType: 'application/octet-stream', ...(priorDb ? { ifMatch: priorDb.blob.etag.replace(/^W\//, '') } : {}) });
    await put('index/devnet.json', serialized, { access: 'public', addRandomSuffix: false, contentType: 'application/json', ...(priorJson ? { ifMatch: priorJson.blob.etag.replace(/^W\//, '') } : {}) });
    console.log('Published durable devnet index to Blob.');
  }
  return snapshot;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) runIndex().catch((error) => { console.error(error); process.exitCode = 1; });
