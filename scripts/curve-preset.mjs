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

/** Fixed-fee, fixed-supply devnet curve. Partner/creator LP is permanently locked. */
export function buildNoxmintCurve(feePercent) {
  if (!FEE_TIERS.includes(feePercent)) throw new RangeError('Unsupported fee tier');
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
    percentageSupplyOnMigration: 25,
    migrationQuoteThreshold: 10,
  });
}

if (process.argv[1]?.endsWith('curve-preset.mjs')) {
  for (const fee of FEE_TIERS) {
    const config = buildNoxmintCurve(fee);
    console.log(`${fee}%: fee numerator ${config.poolFees.baseFee.cliffFeeNumerator.toString()}, migrated pool ${config.migratedPoolFee.poolFeeBps} bps, ${config.curve.length} curve points`);
  }
}
