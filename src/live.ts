import { DynamicBondingCurveClient } from '@meteora-ag/dynamic-bonding-curve-sdk';
import { Connection, PublicKey, type ParsedTransactionWithMeta, type TokenBalance } from '@solana/web3.js';
import { getSplAssetVaultAddress } from '@heliuslabs/spr/addresses';
import { CP_AMM_PROGRAM_ID } from '@meteora-ag/cp-amm-sdk';
import { findGraduatedPool } from './trade';

const WSOL = 'So11111111111111111111111111111111111111112';
const TOKEN_PROGRAM = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');

export type LiveTrade = { signature: string; time?: number; side: 'buy' | 'sell'; sol: number; tokens: number; trader: string; sample: false };
export type LivePool = {
  quoteReserveSol: number; baseReserveTokens: number; baseVault: string; quoteVault: string; creator: string; migrated: boolean;
  creatorFeeSol: number; totalFeesSol: number;
  /** Set once the token has graduated: its Meteora DAMM v2 pool. */
  amm?: { pool: string; priceSol: number; liquiditySol: number; liquidityTokens: number };
};
export type Holder = { owner: string; tokenAccount: string; amount: number; pct: number; label?: 'curve' | 'amm' | 'creator' | 'private' | 'you' };
/** Meteora DAMM v2 pool authority: graduated liquidity sits in token accounts it owns. */
const DAMM_V2_AUTHORITY = 'HLnpSz9h2S4hiLQ43rnSD9XkcUThA7B8hQMKmDaiTLcC';

const connections = new Map<string, Connection>();
const connect = (rpcUrl: string) => { let c = connections.get(rpcUrl); if (!c) { c = new Connection(rpcUrl, 'confirmed'); connections.set(rpcUrl, c); } return c; };

function amountOf(balances: TokenBalance[] | null | undefined, index: number, mint: string) {
  const item = balances?.find((b) => b.accountIndex === index && b.mint === mint);
  return item ? BigInt(item.uiTokenAmount.amount) : null;
}

/** A confirmed single swap against this pool, from its vault balance changes. */
function decodeSwap(tx: ParsedTransactionWithMeta | null, signature: string, pool: string, baseVault: string, quoteVault: string, mint: string, programId: string): LiveTrade | null {
  if (!tx?.meta || tx.meta.err) return null;
  const swaps = tx.meta.logMessages?.filter((log) => /^Program log: Instruction: Swap2?$/.test(log)).length || 0;
  if (swaps !== 1) return null;
  const keys = tx.transaction.message.accountKeys.map((k) => k.pubkey.toBase58());
  const touchesPool = tx.transaction.message.instructions.some((ix) => ix.programId.toBase58() === programId && 'accounts' in ix && ix.accounts.some((a) => a.toBase58() === pool));
  if (!touchesPool) return null;
  const bi = keys.indexOf(baseVault), qi = keys.indexOf(quoteVault);
  if (bi < 0 || qi < 0) return null;
  const preB = amountOf(tx.meta.preTokenBalances, bi, mint), postB = amountOf(tx.meta.postTokenBalances, bi, mint);
  const preQ = amountOf(tx.meta.preTokenBalances, qi, WSOL), postQ = amountOf(tx.meta.postTokenBalances, qi, WSOL);
  if (preB === null || postB === null || preQ === null || postQ === null) return null;
  const db = postB - preB, dq = postQ - preQ;
  if (db === 0n || dq === 0n || (db > 0n) === (dq > 0n)) return null;
  return {
    signature, time: tx.blockTime ? tx.blockTime * 1000 : undefined, side: dq > 0n ? 'buy' : 'sell',
    sol: Number(dq < 0n ? -dq : dq) / 1e9, tokens: Number(db < 0n ? -db : db) / 1e6, trader: keys[0], sample: false,
  };
}

/** Pool state, unclaimed creator fees and the latest swaps, read straight from devnet. */
export async function loadLive(rpcUrl: string, poolAddress: string, mint: string, limit = 40): Promise<{ pool: LivePool; trades: LiveTrade[] }> {
  const connection = connect(rpcUrl);
  const client = new DynamicBondingCurveClient(connection, 'confirmed');
  const poolKey = new PublicKey(poolAddress);
  const state = await client.state.getPool(poolKey);
  if (!state) throw new Error('Pool not found onchain.');
  const ps = state.poolState;
  const baseVault = ps.baseVault.toBase58(), quoteVault = ps.quoteVault.toBase58();
  let creatorFeeSol = 0, totalFeesSol = 0;
  try {
    const fees = await client.state.getPoolFeeMetrics(poolKey);
    creatorFeeSol = Number(fees.current.creatorQuoteFee.toString()) / 1e9;
    totalFeesSol = Number(fees.total.totalTradingQuoteFee.toString()) / 1e9;
  } catch { /* fee metrics are optional for display */ }
  const pool: LivePool = {
    quoteReserveSol: Number(ps.quoteReserve.toString()) / 1e9,
    baseReserveTokens: Number(ps.baseReserve.toString()) / 1e6,
    baseVault, quoteVault, creator: ps.creator.toBase58(), migrated: ps.isMigrated !== 0, creatorFeeSol, totalFeesSol,
  };

  const trades: LiveTrade[] = [];
  /** Swaps against one pool, decoded from its two vault balances. */
  async function swapsOn(address: PublicKey, tokenVault: string, solVault: string, programId: string) {
    const signatures = (await connection.getSignaturesForAddress(address, { limit }, 'confirmed')).filter((s) => !s.err);
    // The site's RPC proxy takes at most five calls per batch.
    for (let i = 0; i < signatures.length; i += 5) {
      const chunk = signatures.slice(i, i + 5);
      const txs = await connection.getParsedTransactions(chunk.map((s) => s.signature), { maxSupportedTransactionVersion: 0, commitment: 'confirmed' });
      txs.forEach((tx, j) => { const t = decodeSwap(tx, chunk[j].signature, address.toBase58(), tokenVault, solVault, mint, programId); if (t) trades.push(t); });
    }
  }
  await swapsOn(poolKey, baseVault, quoteVault, client.program.programId.toBase58());
  if (pool.migrated) {
    try {
      const { pool: ammPool, state: amm } = await findGraduatedPool(connection, new PublicKey(mint));
      const aIsToken = amm.tokenAMint.toBase58() === mint;
      const tokenVault = (aIsToken ? amm.tokenAVault : amm.tokenBVault).toBase58();
      const solVault = (aIsToken ? amm.tokenBVault : amm.tokenAVault).toBase58();
      // sqrtPrice is Q64.64 of B per A in raw units.
      const raw = (Number(amm.sqrtPrice.toString()) / 2 ** 64) ** 2;
      const priceSol = aIsToken ? (raw * 1e6) / 1e9 : 1e6 / (raw * 1e9);
      const [sv, tv] = await Promise.all([connection.getTokenAccountBalance(new PublicKey(solVault)), connection.getTokenAccountBalance(new PublicKey(tokenVault))]);
      pool.amm = { pool: ammPool.toBase58(), priceSol, liquiditySol: Number(sv.value.amount) / 1e9, liquidityTokens: Number(tv.value.amount) / 1e6 };
      await swapsOn(ammPool, tokenVault, solVault, CP_AMM_PROGRAM_ID.toBase58());
    } catch { /* graduated pool reads are optional */ }
  }
  trades.sort((a, b) => (b.time || 0) - (a.time || 0));
  return { pool, trades };
}

/** Top holders with labels, the total holder count and how much sits in Privacy Rings. */
export async function loadHolders(rpcUrl: string, mint: string, ctx: { baseVault?: string; creator?: string; viewer?: string }) {
  const connection = connect(rpcUrl);
  const mintKey = new PublicKey(mint);
  const [largest, ringsVault, all] = await Promise.all([
    connection.getTokenLargestAccounts(mintKey, 'confirmed'),
    getSplAssetVaultAddress(mint as Parameters<typeof getSplAssetVaultAddress>[0]).catch(() => ''),
    connection.getProgramAccounts(TOKEN_PROGRAM, { commitment: 'confirmed', dataSlice: { offset: 64, length: 8 }, filters: [{ dataSize: 165 }, { memcmp: { offset: 0, bytes: mint } }] }).catch(() => null),
  ]);
  const accounts = largest.value.filter((a) => Number(a.amount) > 0).slice(0, 20);
  const parsed = await connection.getMultipleParsedAccounts(accounts.map((a) => a.address), { commitment: 'confirmed' });
  const supply = 1_000_000_000;
  const holders: Holder[] = accounts.map((a, i) => {
    const data = parsed.value[i]?.data;
    const owner = data && 'parsed' in data ? String(data.parsed?.info?.owner || '') : '';
    const address = a.address.toBase58();
    const amount = Number(a.amount) / 1e6;
    const label = address === ctx.baseVault ? 'curve' : address === ringsVault ? 'private' : owner === DAMM_V2_AUTHORITY ? 'amm' : owner && owner === ctx.creator ? 'creator' : owner && owner === ctx.viewer ? 'you' : undefined;
    return { owner, tokenAccount: address, amount, pct: (amount / supply) * 100, label };
  });
  const count = all ? all.filter((acc) => (acc.account.data as Buffer).readBigUInt64LE(0) > 0n).length : null;
  const privateAmount = holders.find((h) => h.label === 'private')?.amount ?? 0;
  return { holders, count, privateAmount, ringsVault };
}

/** The connected wallet's SOL and token balances, for the swap box and sell percentages. */
/**
 * Who first funded each wallet with SOL, the signal bubble maps use to link bundled or insider wallets.
 * Reads up to 4,000 signatures per wallet; a busier wallet's first funder is out of reach and comes back null.
 */
export async function loadFunders(rpcUrl: string, owners: string[]) {
  const connection = connect(rpcUrl);
  const firstSig = new Map<string, string>();
  for (const owner of owners) {
    try {
      // Page back up to 4,000 signatures; the last one is the wallet's first transaction.
      let before: string | undefined;
      for (let page = 0; page < 4; page++) {
        const sigs = await connection.getSignaturesForAddress(new PublicKey(owner), { limit: 1000, before }, 'confirmed');
        if (!sigs.length) break;
        before = sigs[sigs.length - 1].signature;
        if (sigs.length < 1000) { firstSig.set(owner, before); break; }
      }
    } catch { /* unreadable wallet: no funder */ }
  }
  const funders = new Map<string, string | null>(owners.map((o) => [o, null]));
  const entries = [...firstSig.entries()];
  for (let i = 0; i < entries.length; i += 5) {
    const chunk = entries.slice(i, i + 5);
    const txs = await connection.getParsedTransactions(chunk.map(([, s]) => s), { maxSupportedTransactionVersion: 0, commitment: 'confirmed' }).catch(() => []);
    txs.forEach((tx, j) => {
      const owner = chunk[j][0];
      if (!tx) return;
      const transfer = tx.transaction.message.instructions.find((ix) => 'parsed' in ix && ix.program === 'system' && ix.parsed?.type === 'transfer' && ix.parsed.info?.destination === owner);
      const source = transfer && 'parsed' in transfer ? String(transfer.parsed.info.source) : tx.transaction.message.accountKeys[0]?.pubkey.toBase58();
      funders.set(owner, source && source !== owner ? source : null);
    });
  }
  return funders;
}

export async function loadWalletBalances(rpcUrl: string, owner: string, mint: string) {
  const connection = connect(rpcUrl);
  const ownerKey = new PublicKey(owner);
  const [lamports, tokens] = await Promise.all([
    connection.getBalance(ownerKey, 'confirmed'),
    connection.getParsedTokenAccountsByOwner(ownerKey, { mint: new PublicKey(mint) }, 'confirmed'),
  ]);
  const raw = tokens.value.reduce((sum, t) => sum + BigInt(t.account.data.parsed.info.tokenAmount.amount), 0n);
  return { sol: lamports / 1e9, tokens: Number(raw) / 1e6 };
}
