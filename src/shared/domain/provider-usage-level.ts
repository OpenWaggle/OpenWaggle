/**
 * The Usage section's warning tags (#511, ADR 0091): fixed thresholds, with no setting. A window
 * at 80% used or more is near its limit, and at 100% it is reached.
 */
export const PROVIDER_USAGE_NEAR_LIMIT_PERCENT = 80
export const PROVIDER_USAGE_LIMIT_PERCENT = 100

export function providerUsageLevel(usedPercent: number | null) {
  if (usedPercent === null || usedPercent < PROVIDER_USAGE_NEAR_LIMIT_PERCENT) return 'normal'
  return usedPercent >= PROVIDER_USAGE_LIMIT_PERCENT ? 'limit-reached' : 'near-limit'
}

export type ProviderUsageLevel = ReturnType<typeof providerUsageLevel>
