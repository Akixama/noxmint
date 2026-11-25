// Noxmint's own fee share, shared by the fee claimer page and scripts/claim-fees-devnet.mjs.
// Two sources: the partner 20% of each bonding curve's trading fee, and the permanently locked
// DAMM v2 LP positions the fee claimer receives when a launch graduates.
import { DynamicBondingCurveClient } from '@meteora-ag/dynamic-bonding-curve-sdk';
import { CpAmm, getTokenProgram, getUnClaimLpFee } from '@meteora-ag/cp-amm-sdk';
import { PublicKey } from '@solana/web3.js';
import BN from 'bn.js';

const WSOL = 'So11111111111111111111111111111111111111112';

/** Every published config address, across the pump, early and legacy sets. */
export function allConfigAddresses(published) {
  return [published.configs, published.earlyConfigs, published.legacyConfigs]
    .flatMap((set) => Object.values(set || {}))
    .filter((v, i, a) => typeof v === 'string' && a.indexOf(v) === i);
}

/**
 * Read what the fee claimer can collect. Only configs whose on-chain fee claimer is this wallet count,
 * and only LP positions in pools for a token launched under those configs.
 * @returns {Promise<{ curve: Array<{ pool: string, mint: string, migrated: boolean, sol: number, claimedSol: number, totalSol: number, baseRaw: string, quoteRaw: string }>, lp: Array<{ pool: string, position: string, positionNftAccount: string, mint: string, sol: number, tokens: number }>, mismatched: string[] }>}
 */
export async function scanPartnerFees(connection, published, feeClaimer) {
  const claimer = new PublicKey(feeClaimer);
  const dbc = new DynamicBondingCurveClient(connection, 'confirmed');
  const curve = [];
  const mints = new Set();
  const mismatched = [];
  for (const address of allConfigAddresses(published)) {
    const config = await dbc.state.getPoolConfig(address);
    if (!config) continue;
    if (!config.feeClaimer.equals(claimer)) { mismatched.push(address); continue; }
    for (const { publicKey, account } of await dbc.state.getPoolsByConfig(address)) {
      const mint = account.poolState.baseMint.toBase58();
      mints.add(mint);
      const b = await dbc.state.getPoolFeeBreakdown(publicKey);
      curve.push({ pool: publicKey.toBase58(), mint, migrated: account.poolState.isMigrated !== 0, sol: Number(b.partner.unclaimedQuoteFee.toString()) / 1e9, claimedSol: Number(b.partner.claimedQuoteFee.toString()) / 1e9, totalSol: Number(b.partner.totalQuoteFee.toString()) / 1e9, baseRaw: b.partner.unclaimedBaseFee.toString(), quoteRaw: b.partner.unclaimedQuoteFee.toString() });
    }
  }
  const cp = new CpAmm(connection);
  const lp = [];
  for (const { position, positionNftAccount, positionState } of await cp.getPositionsByUser(claimer)) {
    const pool = await cp.fetchPoolState(positionState.pool);
    const a = pool.tokenAMint.toBase58(), b = pool.tokenBMint.toBase58();
    const mint = mints.has(a) ? a : mints.has(b) ? b : null;
    if (!mint || (a !== WSOL && b !== WSOL)) continue;
    const fee = getUnClaimLpFee(pool, positionState);
    const solRaw = a === WSOL ? fee.feeTokenA : fee.feeTokenB;
    const tokenRaw = a === WSOL ? fee.feeTokenB : fee.feeTokenA;
    lp.push({ pool: positionState.pool.toBase58(), position: position.toBase58(), positionNftAccount: positionNftAccount.toBase58(), mint, sol: Number(solRaw.toString()) / 1e9, tokens: Number(tokenRaw.toString()) / 1e6 });
  }
  return { curve, lp, mismatched };
}

/** Unsigned claim transactions for everything with a balance, one per pool or position. */
export async function buildPartnerClaims(connection, scan, feeClaimer) {
  const claimer = new PublicKey(feeClaimer);
  const dbc = new DynamicBondingCurveClient(connection, 'confirmed');
  const cp = new CpAmm(connection);
  const out = [];
  for (const item of scan.curve) {
    if (item.quoteRaw === '0' && item.baseRaw === '0') continue;
    const tx = await dbc.partner.claimPartnerTradingFee({ feeClaimer: claimer, payer: claimer, pool: new PublicKey(item.pool), maxBaseAmount: new BN(item.baseRaw), maxQuoteAmount: new BN(item.quoteRaw), receiver: claimer });
    out.push({ kind: 'curve', label: `Curve fees · ${item.mint.slice(0, 4)}…`, sol: item.sol, tx });
  }
  for (const item of scan.lp) {
    if (item.sol <= 0 && item.tokens <= 0) continue;
    const pool = await cp.fetchPoolState(new PublicKey(item.pool));
    const tx = await cp.claimPositionFee2({
      owner: claimer, position: new PublicKey(item.position), pool: new PublicKey(item.pool), positionNftAccount: new PublicKey(item.positionNftAccount),
      tokenAMint: pool.tokenAMint, tokenBMint: pool.tokenBMint, tokenAVault: pool.tokenAVault, tokenBVault: pool.tokenBVault,
      tokenAProgram: getTokenProgram(pool.tokenAFlag), tokenBProgram: getTokenProgram(pool.tokenBFlag), receiver: claimer, feePayer: claimer,
    });
    out.push({ kind: 'lp', label: `LP fees · ${item.mint.slice(0, 4)}…`, sol: item.sol, tx });
  }
  return out;
}
