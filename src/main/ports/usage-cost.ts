import { Context } from 'effect'
import type {
  AggregateUsageCostViewInput,
  UsageCostScanStats,
} from '../domain/usage-cost/usage-cost-aggregate'

/**
 * Port for the Usage & Cost view. Implementations scan Pi session records on
 * this machine and return them for pure aggregation in the domain layer.
 */
export interface UsageCostScanner {
  readonly collectSessions: (input: {
    /** Inclusive lower record-time bound; `null` scans every file. */
    readonly rangeStartMs: number | null
    /** OpenWaggle's known project paths, for attributing sessions to the project a cwd sits inside. */
    readonly knownProjects?: readonly string[]
  }) => Promise<{
    readonly sessions: AggregateUsageCostViewInput['sessions']
    readonly stats: UsageCostScanStats
  }>
}

/** The Session Host's scanner, one per process: its per-file cache is instance state. */
export class UsageCostScannerService extends Context.Service<
  UsageCostScannerService,
  UsageCostScanner
>()('@openwaggle/UsageCostScanner') {}
