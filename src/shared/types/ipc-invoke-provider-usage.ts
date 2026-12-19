import type { ProviderUsageReadOptions, ProviderUsageReport } from './provider-usage'

/** The Session Summary's Usage section (#511, ADR 0091), answered by the Session Host. */
export interface IpcProviderUsageInvokeChannelMap {
  /**
   * How much of the provider's usage allowance is used, or null when OpenWaggle has no reader for
   * that provider. Only normalized rows cross; credentials never do.
   */
  'providers:get-usage': {
    args: [providerId: string, options?: ProviderUsageReadOptions]
    return: ProviderUsageReport | null
  }
}
