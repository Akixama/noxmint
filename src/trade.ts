import BN from 'bn.js';
import { DynamicBondingCurveClient, SwapMode, getCurrentPoint } from '@meteora-ag/dynamic-bonding-curve-sdk';
import { PublicKey } from '@solana/web3.js';
import { devnetConnection, verifyConfig, type BrowserWallet, type LaunchFee, type CreatorFeeShare, type CurveId } from './chain';
import { parseTokenAmount } from './amount.mjs';
export { formatTokenAmount } from './amount.mjs';

export type TradeSide = 'buy' | 'sell';
export interface TradeQuote {
  pool: string;
  configAddress: string;
  mint: string;
  fee: LaunchFee;
  creatorFeeShare: CreatorFeeShare;
  curve: CurveId;
  side: TradeSide;
  inputAmount: string;
  amountInRaw: string;
  expectedAmountOutRaw: string;
  minimumAmountOutRaw: string;
  slippageBps: number;
  quotedAt: number;
}

/** A quote is tied to a verified config and a live, unmigrated devnet pool. */
export async function quoteDevnetTrade(rpcUrl: string, poolAddress: string, configAddress: string, fee: LaunchFee, creatorFeeShare: CreatorFeeShare, curve: CurveId, side: TradeSide, inputAmount: string, slippageBps: number): Promise<TradeQuote> {
  if (!Number.isInteger(slippageBps) || slippageBps < 10 || slippageBps > 500) throw new Error('Slippage must be between 0.1% and 5%.');
  const amountIn = parseTokenAmount(inputAmount, side === 'buy' ? 9 : 6);
  const connection = await devnetConnection(rpcUrl);
  const { client, config } = await verifyConfig(connection, configAddress, fee, creatorFeeShare, curve);
  const poolKey = new PublicKey(poolAddress);
  const pool = await client.state.getPool(poolKey);
  if (!pool || !pool.poolState.config.equals(new PublicKey(configAddress))) throw new Error('Pool does not belong to the verified Noxmint config.');
  if (pool.poolState.isMigrated !== 0) throw new Error('This pool has graduated; curve trading has ended.');
  const currentPoint = await getCurrentPoint(connection, config.activationType);
  const quote = client.pool.swapQuote2({
    virtualPool: pool,
    config,
    swapBaseForQuote: side === 'sell',
    amountIn,
    slippageBps,
    hasReferral: false,
    eligibleForFirstSwapWithMinFee: false,
    currentPoint,
    swapMode: side === 'buy' ? SwapMode.PartialFill : SwapMode.ExactIn,
  });
  if (!quote.minimumAmountOut || quote.minimumAmountOut.isZero()) throw new Error('The quote has no usable output.');
  return {
    pool: poolAddress,
    configAddress,
    mint: pool.poolState.baseMint.toBase58(),
    fee,
    creatorFeeShare,
    curve,
    side,
    inputAmount,
    amountInRaw: amountIn.toString(),
    expectedAmountOutRaw: quote.excludedTransferFeeAmountOut.toString(),
    minimumAmountOutRaw: quote.minimumAmountOut.toString(),
    slippageBps,
    quotedAt: Date.now(),
  };
}

/** Recheck the quote, then request a wallet signature and confirm the devnet swap. */
export async function executeDevnetTrade(wallet: BrowserWallet, rpcUrl: string, accepted: TradeQuote) {
  if (Date.now() - accepted.quotedAt > 30_000) throw new Error('Quote expired. Refresh it before trading.');
  const fresh = await quoteDevnetTrade(rpcUrl, accepted.pool, accepted.configAddress, accepted.fee, accepted.creatorFeeShare, accepted.curve, accepted.side, accepted.inputAmount, accepted.slippageBps);
  if (new BN(fresh.minimumAmountOutRaw).lt(new BN(accepted.minimumAmountOutRaw))) throw new Error('The market moved beyond the accepted quote. Refresh it before trading.');
  if (fresh.mint !== accepted.mint || fresh.amountInRaw !== accepted.amountInRaw) throw new Error('Pool or amount changed. Refresh the quote.');
  const connection = await devnetConnection(rpcUrl);
  const client = new DynamicBondingCurveClient(connection, 'confirmed');
  const transaction = await client.pool.swap2({
    owner: wallet.publicKey,
    payer: wallet.publicKey,
    pool: new PublicKey(accepted.pool),
    swapBaseForQuote: accepted.side === 'sell',
    referralTokenAccount: null,
    swapMode: accepted.side === 'buy' ? SwapMode.PartialFill : SwapMode.ExactIn,
    amountIn: new BN(accepted.amountInRaw),
    minimumAmountOut: new BN(accepted.minimumAmountOutRaw),
  });
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('confirmed');
  transaction.recentBlockhash = blockhash;
  transaction.feePayer = wallet.publicKey;
  const signed = await wallet.signTransaction(transaction);
  const simulation = await connection.simulateTransaction(signed);
  if (simulation.value.err) throw new Error(`Trade simulation failed: ${JSON.stringify(simulation.value.err)}`);
  const signature = await connection.sendRawTransaction(signed.serialize());
  const confirmation = await connection.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, 'confirmed');
  if (confirmation.value.err) throw new Error(`Trade failed: ${JSON.stringify(confirmation.value.err)}`);
  return signature;
}
