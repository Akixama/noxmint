import {
  ActivationType,
  BaseFeeMode,
  CollectFeeMode,
  DammV2DynamicFeeMode,
  MigratedCollectFeeMode,
  MigrationFeeOption,
  MigrationOption,
  TokenAuthorityOption,
  TokenDecimal,
  TokenType,
  buildCurve,
} from '@meteora-ag/dynamic-bonding-curve-sdk';

export const FEE_TIERS = [2, 3, 4];

/**
 * Curve shapes. 'pump' matches the market sizes traders expect from pump.fun-style launchpads:
 * 80% of supply sells on the curve for 85 SOL, then 20% plus the 85 SOL seed DAMM v2.
 * Market cap runs from about 26.6 SOL to 425 SOL. 'small' is the earlier 10 SOL devnet curve
 * (4.4 to 40 SOL), kept so pools launched under it still verify.
 */
export const CURVES = {
  small: { migrationQuoteThreshold: 10, percentageSupplyOnMigration: 25 },
  pump: { migrationQuoteThreshold: 85, percentageSupplyOnMigration: 20 },
};

/** Fixed-fee, fixed-supply devnet curve. Partner/creator LP is permanently locked. */
export function buildNoxmintCurve(feePercent, curve = 'pump') {
  if (!FEE_TIERS.includes(feePercent)) throw new RangeError('Unsupported fee tier');
  const shape = CURVES[curve];
  if (!shape) throw new RangeError('Unknown curve');
  const feeBps = feePercent * 100;
  return buildCurve({
    token: {
      tokenType: TokenType.SPLToken,
      tokenBaseDecimal: TokenDecimal.SIX,
      tokenQuoteDecimal: TokenDecimal.NINE,
      tokenAuthorityOption: TokenAuthorityOption.Immutable,
      totalTokenSupply: 1_000_000_000,
      leftover: 0,
    },
    fee: {
      baseFeeParams: {
        baseFeeMode: BaseFeeMode.FeeSchedulerLinear,
        feeSchedulerParam: {
          startingFeeBps: feeBps,
          endingFeeBps: feeBps,
          numberOfPeriod: 0,
          totalDuration: 0,
        },
      },
      dynamicFeeEnabled: false,
      collectFeeMode: CollectFeeMode.QuoteToken,
      creatorTradingFeePercentage: 80,
      poolCreationFee: 0,
      enableFirstSwapWithMinFee: false,
    },
    migration: {
      migrationOption: MigrationOption.MET_DAMM_V2,
      migrationFeeOption: MigrationFeeOption.Customizable,
      migrationFee: { feePercentage: 0, creatorFeePercentage: 0 },
      migratedPoolFee: {
        collectFeeMode: MigratedCollectFeeMode.QuoteToken,
        dynamicFee: DammV2DynamicFeeMode.Disabled,
        poolFeeBps: feeBps,
      },
    },
    liquidityDistribution: {
      partnerLiquidityPercentage: 0,
      partnerPermanentLockedLiquidityPercentage: 20,
      creatorLiquidityPercentage: 0,
      creatorPermanentLockedLiquidityPercentage: 80,
    },
    lockedVesting: {
      totalLockedVestingAmount: 0,
      numberOfVestingPeriod: 0,
      cliffUnlockAmount: 0,
      totalVestingDuration: 0,
      cliffDurationFromMigrationTime: 0,
    },
    activationType: ActivationType.Timestamp,
    percentageSupplyOnMigration: shape.percentageSupplyOnMigration,
    migrationQuoteThreshold: shape.migrationQuoteThreshold,
  });
}

if (process.argv[1]?.endsWith('curve-preset.mjs')) {
  for (const curve of Object.keys(CURVES)) for (const fee of FEE_TIERS) {
    const config = buildNoxmintCurve(fee, curve);
    console.log(`${curve} ${fee}%: threshold ${config.migrationQuoteThreshold.toString()} lamports, sqrtPrice ${config.curve[0].sqrtPrice.toString()}, liquidity ${config.curve[0].liquidity.toString()}, fee numerator ${config.poolFees.baseFee.cliffFeeNumerator.toString()}, migrated pool ${config.migratedPoolFee.poolFeeBps} bps, ${config.curve.length} curve points`);
  }
}
