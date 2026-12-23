import * as Layer from 'effect/Layer'
import type { UsageCostScanner } from '../../../ports/usage-cost'
import { UsageCostScannerService } from '../../../ports/usage-cost'

/**
 * The Pi session scanner, loaded when the Usage view first opens rather than with the Host
 * (A-F5). The layer is built once per runtime, so the process keeps one scanner and its cache.
 */
export const LazyPiUsageCostScannerLive = Layer.sync(UsageCostScannerService, () => {
  let scanner: Promise<UsageCostScanner> | null = null
  return {
    collectSessions: async (input) => {
      scanner ??= import('./pi-usage-cost-scanner').then((module) =>
        module.createHostPiUsageCostScanner(),
      )
      return (await scanner).collectSessions(input)
    },
  } satisfies UsageCostScanner
})
