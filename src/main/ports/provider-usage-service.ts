import type { ProviderUsageReadOptions, ProviderUsageReport } from '@shared/types/provider-usage'
import { Context, type Effect } from 'effect'

/**
 * One provider's usage reader (ADR 0091): an adapter per provider, which reads its stored
 * credential read-only, never renews it, and answers normalized rows only.
 */
export interface ProviderUsageReader {
  readonly providerId: string
  readonly read: (options: ProviderUsageReadOptions) => Promise<ProviderUsageReport>
}

export interface ProviderUsageServiceShape {
  /**
   * How much of the provider's usage allowance is used, or null when OpenWaggle has no reader for
   * it. A read that fails answers a report with its problem, never an error.
   */
  readonly read: (
    providerId: string,
    options: ProviderUsageReadOptions,
  ) => Effect.Effect<ProviderUsageReport | null>
}

export class ProviderUsageService extends Context.Service<
  ProviderUsageService,
  ProviderUsageServiceShape
>()('@openwaggle/ProviderUsageService') {}
