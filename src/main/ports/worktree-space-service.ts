import { Context, type Effect } from 'effect'

/** Active/in-use worktrees reuse a measurement for an hour unless marked dirty. */
export const WORKTREE_SPACE_CACHE_MS = 3_600_000
/** Archived/idle worktrees reuse a persisted measurement for a day across Host restarts. */
export const WORKTREE_SPACE_ARCHIVED_CACHE_MS = 86_400_000

export interface WorktreeSpaceMeasurement {
  readonly reclaimableBytes: number
  readonly measuredAt: number
}

export interface WorktreeSpaceMeasureOptions {
  /** Skip cached measurements and walk the folder again. */
  readonly force?: boolean
  /** Background warming yields to foreground measurements when both wait. */
  readonly priority?: 'foreground' | 'background'
  /** Cache freshness window in milliseconds; defaults to the active worktree window (1 hour). */
  readonly maxAgeMs?: number
}

/** Reclaimable space (CONTEXT.md): what removing a worktree folder would free. */
export interface WorktreeSpaceServiceShape {
  /** A measurement newer than the cache window, or a fresh one. */
  readonly measure: (
    worktreePath: string,
    options?: WorktreeSpaceMeasureOptions,
  ) => Effect.Effect<WorktreeSpaceMeasurement, Error>
  /**
   * The last measurement still within `maxAgeMs` (or any persisted/cached measurement when
   * `maxAgeMs` is `Infinity`), without walking the disk.
   */
  readonly cached: (
    worktreePath: string,
    maxAgeMs?: number,
  ) => Effect.Effect<WorktreeSpaceMeasurement | null>
  /**
   * Mark a worktree dirty so the next background pass or `measure` re-walks it, while keeping the
   * last measurement readable so the UI does not flash unknown while refreshing.
   */
  readonly markDirty: (worktreePath: string) => Effect.Effect<void>
  readonly isDirty: (worktreePath: string) => Effect.Effect<boolean>
  /** Drop cached measurements for worktrees no longer listed and flush persistence. */
  readonly prune: (keepPaths: ReadonlySet<string>) => Effect.Effect<void>
  readonly forget: (worktreePath: string) => Effect.Effect<void>
  /** Release an idle worker thread and flush pending cache writes. */
  readonly slim: () => Effect.Effect<void>
}

export class WorktreeSpaceService extends Context.Service<
  WorktreeSpaceService,
  WorktreeSpaceServiceShape
>()('@openwaggle/WorktreeSpaceService') {}
