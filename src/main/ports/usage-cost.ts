import { Context } from 'effect'
import type { Effect } from 'effect/Effect'
import type { UsageCostKnownSession } from '../domain/usage-cost/usage-cost-layout'
import type {
  AggregateUsageCostViewInput,
  UsageCostManagedWorktree,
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
    /** OpenWaggle's managed worktrees, for sessions whose worktree folder has been removed. */
    readonly managedWorktrees?: readonly UsageCostManagedWorktree[]
  }) => Promise<{
    readonly sessions: AggregateUsageCostViewInput['sessions']
    /** Pi's name of each `provider/model` the sessions used, where Pi knows the model. */
    readonly modelNames: Readonly<Record<string, string>>
    readonly stats: UsageCostScanStats
  }>
}

/** The Session Host's scanner, one per process: its per-file cache is instance state. */
export class UsageCostScannerService extends Context.Service<
  UsageCostScannerService,
  UsageCostScanner
>()('@openwaggle/UsageCostScanner') {}

/**
 * The managed worktrees OpenWaggle has a Workspace record for, removed folders included, so the
 * Usage & Cost view attributes their sessions to the project (CONTEXT.md: Owning project).
 */
export interface UsageCostManagedWorktrees {
  readonly list: () => Effect<readonly UsageCostManagedWorktree[], Error>
}

export class UsageCostManagedWorktreesService extends Context.Service<
  UsageCostManagedWorktreesService,
  UsageCostManagedWorktrees
>()('@openwaggle/UsageCostManagedWorktrees') {}

/**
 * OpenWaggle's Sessions by their Pi session file, with their titles, Hives and worktree branches,
 * for the Usage & Cost page's Hives & sessions layout.
 */
export interface UsageCostKnownSessions {
  readonly list: () => Effect<readonly UsageCostKnownSession[], Error>
}

export class UsageCostKnownSessionsService extends Context.Service<
  UsageCostKnownSessionsService,
  UsageCostKnownSessions
>()('@openwaggle/UsageCostKnownSessions') {}
