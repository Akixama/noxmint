import { DynamicBondingCurveClient, FEE_DENOMINATOR, MigrationOption, TokenAuthorityOption, deriveDbcPoolAddress } from '@meteora-ag/dynamic-bonding-curve-sdk';
import { Connection, Keypair, PublicKey, type Transaction } from '@solana/web3.js';

export type LaunchFee = 2 | 3 | 4;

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
}

const EXPECTED_SUPPLY = '1000000000000000'; // 1B tokens with 6 decimals

/** Read the actual devnet config before any launch signature. */
export async function verifyConfig(connection: Connection, configAddress: string, fee: LaunchFee) {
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
  const locked = config.partnerPermanentLockedLiquidityPercentage + config.creatorPermanentLockedLiquidityPercentage;
  if (locked !== 100 || config.partnerLiquidityPercentage !== 0 || config.creatorLiquidityPercentage !== 0) throw new Error('Liquidity is not permanently locked.');
  if (!config.quoteMint.equals(new PublicKey('So11111111111111111111111111111111111111112'))) throw new Error('The quote asset is not wrapped SOL.');
  if (config.creatorTradingFeePercentage !== 30) throw new Error('The creator fee share does not match the receipt.');
  return { client, config };
}

/** List only pools under Noxmint configs that pass the receipt checks. */
export async function listVerifiedPools(rpcUrl: string, configs: Record<string, string>) {
  if (!rpcUrl.includes('devnet')) throw new Error('Market reads are restricted to devnet.');
  const connection = new Connection(rpcUrl, 'confirmed');
  const pools = [] as Array<{ mint: string; pool: string; fee: LaunchFee; progress: number }>;
  for (const fee of [2, 3, 4] as const) {
    const configAddress = configs[String(fee)];
    if (!configAddress) continue;
    const { client } = await verifyConfig(connection, configAddress, fee);
    const found = await client.state.getPoolsByConfig(configAddress);
    for (const item of found) {
      const progress = await client.state.getPoolQuoteTokenCurveProgress(item.publicKey);
      pools.push({ mint: item.account.poolState.baseMint.toBase58(), pool: item.publicKey.toBase58(), fee, progress });
    }
  }
  return pools;
}

/** Build, simulate, request one wallet signature, send, and confirm a devnet launch. */
export async function launchOnDevnet(wallet: BrowserWallet, input: LaunchInput, rpcUrl: string) {
  if (!rpcUrl.includes('devnet')) throw new Error('Noxmint launch code is restricted to devnet.');
  if (!/^https:\/\//.test(input.metadataUri)) throw new Error('Metadata must be served over HTTPS.');
  if (!/^[A-Z0-9]{1,10}$/.test(input.symbol)) throw new Error('Invalid token ticker.');
  const connection = new Connection(rpcUrl, 'confirmed');
  const { client } = await verifyConfig(connection, input.configAddress, input.fee);
  const mint = Keypair.generate();
  const transaction = await client.creator.createPool({
    baseMint: mint.publicKey,
    config: new PublicKey(input.configAddress),
    name: input.name,
    symbol: input.symbol,
    uri: input.metadataUri,
    payer: wallet.publicKey,
    poolCreator: wallet.publicKey,
  });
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
