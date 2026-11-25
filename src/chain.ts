import { DynamicBondingCurveClient, FEE_DENOMINATOR, MigrationOption, TokenAuthorityOption, deriveDbcPoolAddress } from '@meteora-ag/dynamic-bonding-curve-sdk';
import { Connection, Keypair, PublicKey, type AccountInfo, type Transaction } from '@solana/web3.js';
import { Buffer } from 'buffer';
import BN from 'bn.js';
import { curveBuy } from './ui/data';

export type LaunchFee = 2 | 3 | 4;
export type CreatorFeeShare = 30 | 80;
/** 'pump': 85 SOL to graduate (26.6 → 425 SOL market cap). 'small': the earlier 10 SOL devnet curve. */
export type CurveId = 'pump' | 'small';
export type ConfigSets = { configs: Record<string, string>; earlyConfigs?: Record<string, string>; legacyConfigs?: Record<string, string> };

export interface BrowserWallet {
  publicKey: PublicKey;
  signTransaction(transaction: Transaction): Promise<Transaction>;
}

export interface LaunchInput {
  name: string;
  symbol: string;
  metadataUri: string;
  fee: LaunchFee;
  configAddress: string;
  /** Optional SOL the creator buys inside the launch transaction. */
  firstBuySol?: number;
}

const EXPECTED_SUPPLY = '1000000000000000'; // 1B tokens with 6 decimals
const EXPECTED_CURVES: Record<CurveId, { threshold: string; sqrtPrice: string; liquidity: string }> = {
  pump: { threshold: '85000000000', sqrtPrice: '380289371323205464', liquidity: '101410499114926426945869779702224' },
  small: { threshold: '10000000000', sqrtPrice: '116667453374270317', liquidity: '43750295283781162406906526688341' },
};

/** Every published config set, newest first, with the terms its pools were launched under. */
export function configSets(sets: ConfigSets) {
  return [
    { configs: sets.configs, creatorFeeShare: 80 as CreatorFeeShare, curve: 'pump' as CurveId },
    { configs: sets.earlyConfigs || {}, creatorFeeShare: 80 as CreatorFeeShare, curve: 'small' as CurveId },
    { configs: sets.legacyConfigs || {}, creatorFeeShare: 30 as CreatorFeeShare, curve: 'small' as CurveId },
  ];
}
const DEVNET_GENESIS_HASH = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const TOKEN_METADATA_PROGRAM = new PublicKey('metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s');

function readTokenIdentity(account: AccountInfo<Buffer> | null, mint: PublicKey) {
  if (!account || !account.owner.equals(TOKEN_METADATA_PROGRAM) || account.data[0] !== 4 || account.data.length < 73) return null;
  if (!new PublicKey(account.data.subarray(33, 65)).equals(mint)) return null;
  let offset = 65;
  const read = (maximum: number) => {
    if (offset + 4 > account.data.length) return null;
    const length = account.data.readUInt32LE(offset);
    offset += 4;
    if (length > maximum || offset + length > account.data.length) return null;
    const value = new TextDecoder().decode(account.data.subarray(offset, offset + length)).replace(/\0+$/, '').trim();
    offset += length;
    return value;
  };
  const name = read(32);
  const symbol = read(10);
  const uri = read(200);
  return name && symbol ? { name, symbol, uri: uri || '' } : null;
}

export async function devnetConnection(rpcUrl: string) {
  const url = new URL(rpcUrl);
  if (url.protocol !== 'https:') throw new Error('A secure Solana devnet RPC URL is required.');
  const connection = new Connection(rpcUrl, 'confirmed');
  if (await connection.getGenesisHash() !== DEVNET_GENESIS_HASH) {
    throw new Error('The selected RPC is not connected to Solana devnet.');
  }
  return connection;
}

/** Read the actual devnet config before any launch signature. */
export async function verifyConfig(connection: Connection, configAddress: string, fee: LaunchFee, creatorFeeShare: CreatorFeeShare = 80, curve: CurveId = 'pump') {
  const expected = EXPECTED_CURVES[curve];
  const client = new DynamicBondingCurveClient(connection, 'confirmed');
  const config = await client.state.getPoolConfig(new PublicKey(configAddress));
  if (!config) throw new Error('The selected Meteora config was not found on chain.');
  const expectedNumerator = Math.round(fee * FEE_DENOMINATOR / 100);
  if (!config.poolFees.baseFee.cliffFeeNumerator.eqn(expectedNumerator)) throw new Error('The curve fee does not match the selected tier.');
  if (config.poolFees.baseFee.firstFactor !== 0) throw new Error('The curve fee changes over time.');
  if (config.migratedPoolFeeBps !== fee * 100) throw new Error('The graduated pool fee does not match the curve fee.');
  if (config.migrationOption !== MigrationOption.MET_DAMM_V2) throw new Error('The config does not graduate to DAMM v2.');
  if (config.tokenUpdateAuthority !== TokenAuthorityOption.Immutable) throw new Error('Token metadata or mint authority is mutable.');
  if (config.fixedTokenSupplyFlag !== 1) throw new Error('Token supply is not fixed.');
  if (config.preMigrationTokenSupply.toString() !== EXPECTED_SUPPLY) throw new Error('Unexpected token supply.');
  if (config.postMigrationTokenSupply.toString() !== EXPECTED_SUPPLY) throw new Error('Token supply changes at graduation.');
  if (config.migrationQuoteThreshold.toString() !== expected.threshold) throw new Error('Unexpected graduation threshold.');
  if (config.curve[0]?.sqrtPrice.toString() !== expected.sqrtPrice || config.curve[0]?.liquidity.toString() !== expected.liquidity) throw new Error('The on-chain curve does not match the Noxmint preset.');
  const locked = config.partnerPermanentLockedLiquidityPercentage + config.creatorPermanentLockedLiquidityPercentage;
  if (locked !== 100 || config.partnerLiquidityPercentage !== 0 || config.creatorLiquidityPercentage !== 0 || config.creatorPermanentLockedLiquidityPercentage !== creatorFeeShare || config.partnerPermanentLockedLiquidityPercentage !== 100 - creatorFeeShare) throw new Error('Liquidity lock or split does not match the launch terms.');
  if (!config.quoteMint.equals(new PublicKey('So11111111111111111111111111111111111111112'))) throw new Error('The quote asset is not wrapped SOL.');
  if (config.creatorTradingFeePercentage !== creatorFeeShare) throw new Error('The creator fee share does not match the launch terms.');
  return { client, config };
}

/** List only pools under Noxmint configs that pass the receipt checks. */
export async function listVerifiedPools(rpcUrl: string, sets: ConfigSets) {
  const connection = await devnetConnection(rpcUrl);
  const pools = [] as Array<{ mint: string; name: string; symbol: string; pool: string; creator: string; config: string; fee: LaunchFee; creatorFeeShare: CreatorFeeShare; curve: CurveId; progress: number; migrated: boolean; uri: string }>;
  for (const { configs, creatorFeeShare, curve } of configSets(sets)) for (const fee of [2, 3, 4] as const) {
    const configAddress = configs[String(fee)];
    if (!configAddress) continue;
    const { client } = await verifyConfig(connection, configAddress, fee, creatorFeeShare, curve);
    const found = await client.state.getPoolsByConfig(configAddress);
    for (const item of found) {
      const migrated = item.account.poolState.isMigrated !== 0;
      const progress = migrated ? 1 : await client.state.getPoolQuoteTokenCurveProgress(item.publicKey);
      const mint = item.account.poolState.baseMint;
      const [metadataAddress] = PublicKey.findProgramAddressSync([Buffer.from('metadata'), TOKEN_METADATA_PROGRAM.toBuffer(), mint.toBuffer()], TOKEN_METADATA_PROGRAM);
      const identity = readTokenIdentity(await connection.getAccountInfo(metadataAddress), mint);
      pools.push({ mint: mint.toBase58(), name: identity?.name || '', symbol: identity?.symbol || '', pool: item.publicKey.toBase58(), creator: item.account.poolState.creator.toBase58(), config: configAddress, fee, creatorFeeShare, curve, progress, migrated, uri: identity?.uri || '' });
    }
  }
  return pools;
}

/** Build, simulate, request one wallet signature, send, and confirm a devnet launch. */
export async function launchOnDevnet(wallet: BrowserWallet, input: LaunchInput, rpcUrl: string) {
  if (!input.name || new TextEncoder().encode(input.name).length > 32) throw new Error('Token name must be 1–32 UTF-8 bytes.');
  if (!/^https:\/\//.test(input.metadataUri)) throw new Error('Metadata must be served over HTTPS.');
  if (!/^[A-Z0-9]{1,10}$/.test(input.symbol)) throw new Error('Invalid token ticker.');
  const connection = await devnetConnection(rpcUrl);
  const { client } = await verifyConfig(connection, input.configAddress, input.fee);
  const mint = Keypair.generate();
  const createPoolParam = {
    baseMint: mint.publicKey,
    config: new PublicKey(input.configAddress),
    name: input.name,
    symbol: input.symbol,
    uri: input.metadataUri,
    payer: wallet.publicKey,
    poolCreator: wallet.publicKey,
  };
  const firstBuy = input.firstBuySol && input.firstBuySol > 0 ? input.firstBuySol : 0;
  if (firstBuy > 50) throw new Error('Keep the first buy at 50 SOL or less.');
  // The first buy lands in the same transaction, at the curve's opening price. Allow 5% slippage on the estimate.
  const transaction = firstBuy > 0
    ? await client.creator.createPoolWithFirstBuy({
      createPoolParam,
      firstBuyParam: {
        buyer: wallet.publicKey,
        receiver: wallet.publicKey,
        buyAmount: new BN(Math.round(firstBuy * 1e9)),
        minimumAmountOut: new BN(Math.floor(curveBuy(firstBuy, 0, input.fee, 'pump').tokens * 0.95 * 1e6)),
        referralTokenAccount: null,
      },
    })
    : await client.creator.createPool(createPoolParam);
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('confirmed');
  transaction.recentBlockhash = blockhash;
  transaction.feePayer = wallet.publicKey;
  transaction.partialSign(mint);
  const signed = await wallet.signTransaction(transaction);
  const simulation = await connection.simulateTransaction(signed);
  if (simulation.value.err) throw new Error(`Launch simulation failed: ${JSON.stringify(simulation.value.err)}`);
  const signature = await connection.sendRawTransaction(signed.serialize());
  const confirmation = await connection.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, 'confirmed');
  if (confirmation.value.err) throw new Error(`Launch failed: ${JSON.stringify(confirmation.value.err)}`);
  const poolAddress = deriveDbcPoolAddress(new PublicKey('So11111111111111111111111111111111111111112'), mint.publicKey, new PublicKey(input.configAddress));
  const pool = await client.state.getPool(poolAddress);
  if (!pool || !pool.poolState.baseMint.equals(mint.publicKey) || !pool.poolState.config.equals(new PublicKey(input.configAddress))) {
    throw new Error(`Transaction ${signature} confirmed, but its pool could not be verified yet. Check the transaction before retrying.`);
  }
  return { mint: mint.publicKey.toBase58(), pool: poolAddress.toBase58(), signature };
}

/** Unclaimed creator trading fees (SOL) for pools this wallet created. */
export async function creatorFees(rpcUrl: string, pools: string[]) {
  const connection = await devnetConnection(rpcUrl);
  const client = new DynamicBondingCurveClient(connection, 'confirmed');
  const out: Record<string, { unclaimedSol: number; claimedSol: number }> = {};
  for (const pool of pools) {
    try {
      const b = await client.state.getPoolFeeBreakdown(pool);
      out[pool] = { unclaimedSol: Number(b.creator.unclaimedQuoteFee.toString()) / 1e9, claimedSol: Number(b.creator.claimedQuoteFee.toString()) / 1e9 };
    } catch { /* skip pools that fail to read */ }
  }
  return out;
}

/** Claim this creator's unclaimed trading fees from one pool, after a simulation. */
export async function claimCreatorFees(wallet: BrowserWallet, rpcUrl: string, poolAddress: string) {
  const connection = await devnetConnection(rpcUrl);
  const client = new DynamicBondingCurveClient(connection, 'confirmed');
  const pool = new PublicKey(poolAddress);
  const state = await client.state.getPool(pool);
  if (!state || !state.poolState.creator.equals(wallet.publicKey)) throw new Error('Only the wallet that launched this token can claim its creator fees.');
  const before = await client.state.getPoolFeeBreakdown(pool);
  if (before.creator.unclaimedQuoteFee.isZero() && before.creator.unclaimedBaseFee.isZero()) throw new Error('There are no creator fees to claim yet.');
  const transaction = await client.creator.claimCreatorTradingFee({
    creator: wallet.publicKey, payer: wallet.publicKey, pool,
    maxBaseAmount: before.creator.unclaimedBaseFee, maxQuoteAmount: before.creator.unclaimedQuoteFee, receiver: wallet.publicKey,
  });
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('confirmed');
  transaction.recentBlockhash = blockhash;
  transaction.feePayer = wallet.publicKey;
  const signed = await wallet.signTransaction(transaction);
  const simulation = await connection.simulateTransaction(signed);
  if (simulation.value.err) throw new Error(`Claim simulation failed: ${JSON.stringify(simulation.value.err)}`);
  const signature = await connection.sendRawTransaction(signed.serialize());
  const confirmation = await connection.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, 'confirmed');
  if (confirmation.value.err) throw new Error(`Claim failed: ${JSON.stringify(confirmation.value.err)}`);
  return { signature, sol: Number(before.creator.unclaimedQuoteFee.toString()) / 1e9 };
}
