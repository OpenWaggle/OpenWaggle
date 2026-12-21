import type { SchemaType } from '@shared/schema'
import type {
  automaticWorktreeRemovalSettingsSchema,
  worktreeArchiveAndRemovePayloadSchema,
} from '@shared/schemas/worktree-inventory'
import type { WorkspacePreparation } from './workspace-preparation'
import type { WorktreeRemovalBlocker, WorktreeSessionUsage } from './worktree-usage'

/** The archive ages Automatic worktree removal offers (ADR 0060). */
export const AUTOMATIC_WORKTREE_REMOVAL_DAY_OPTIONS = [7, 14, 30, 60, 90] as const
export type AutomaticWorktreeRemovalDays = (typeof AUTOMATIC_WORKTREE_REMOVAL_DAY_OPTIONS)[number]

export function isAutomaticWorktreeRemovalDays(
  value: unknown,
): value is AutomaticWorktreeRemovalDays {
  return AUTOMATIC_WORKTREE_REMOVAL_DAY_OPTIONS.some((days) => days === value)
}

/** Automatic worktree removal (CONTEXT.md): off until the user turns it on. */
export type AutomaticWorktreeRemovalSettings = SchemaType<
  typeof automaticWorktreeRemovalSettingsSchema
>

export const DEFAULT_AUTOMATIC_WORKTREE_REMOVAL: AutomaticWorktreeRemovalSettings = {
  enabled: false,
  archivedDays: 30,
}

/** A Session that works in a worktree, with its Archive time. */
export type WorktreeInventorySession = WorktreeSessionUsage

/**
 * What keeps a worktree out of "Safe to remove". Each one has its own way out on the page:
 * archiving the Sessions, discarding the changes, pushing or accepting the loss of commits, or
 * recovering the failed cleanup.
 */
export type WorktreeAttention =
  /** Sessions that are not archived work in it; Archive & remove archives them first. */
  | { readonly kind: 'open-sessions'; readonly count: number }
  | { readonly kind: 'uncommitted-changes'; readonly count: number }
  /** Commits on its HEAD that no remote has. The branch is kept either way. */
  | { readonly kind: 'unpublished-commits'; readonly count: number }
  /**
   * Remove would refuse it for what removing it would lose beyond its own changes: work in a
   * submodule (changes, commits or a stash only its repository has, worktrees of its own, an
   * operation in progress, edits in marked files), a submodule folder with no checkout that holds
   * files, an ignored or tracked folder that holds a repository, or something it cannot read. The
   * name is older than most of these. `message` is the sentence Remove refuses it with.
   */
  | { readonly kind: 'submodule-work'; readonly message: string }
  | { readonly kind: 'cleanup-failed' }
  | { readonly kind: 'locked' }
  /** Git could not report its changes or commits, so nothing can be promised about it. */
  | { readonly kind: 'unknown-state' }
  /** Created outside OpenWaggle: nothing records what its ignored files are for. */
  | { readonly kind: 'unmanaged' }
  /** In the managed worktree folder but not recorded here: another profile may be using it. */
  | { readonly kind: 'unrecorded' }

export type WorktreeInventoryGroup = 'safe' | 'decide' | 'in-use'

/** Why Automatic worktree removal keeps a worktree it would otherwise remove. */
export type AutomaticWorktreeRemovalKeptReason =
  | 'in-use'
  | 'uncommitted-changes'
  | 'unpublished-commits'
  | 'submodule-work'
  | 'cleanup-failed'
  | 'locked'
  | 'unknown-state'

/** What Automatic worktree removal will do with one worktree, under the current setting. */
export type AutomaticWorktreeRemovalDecision =
  /** The rule is off, or the worktree is not one it removes (no Session, not managed). */
  | { readonly kind: 'not-applicable' }
  /** Every bound Session is archived, but not yet for the chosen number of days. */
  | { readonly kind: 'waiting'; readonly dueAt: number }
  | { readonly kind: 'due'; readonly dueAt: number }
  | {
      readonly kind: 'kept'
      readonly dueAt: number
      readonly reason: AutomaticWorktreeRemovalKeptReason
    }

/** A Workspace cleanup that failed and retained the worktree (ADR 0038), as removal recovers it. */
export interface WorktreeCleanupFailure {
  /** The project whose Workspace cleanup failed, which its recovery reads and retries in. */
  readonly projectPath: string
  readonly preparation: WorkspacePreparation
  readonly generationMismatch?: boolean
  readonly generationMismatchMessage?: string
}

/** One worktree on Settings > Worktrees. Main checkouts are never listed. */
export interface WorktreeInventoryEntry {
  readonly path: string
  /**
   * A project OpenWaggle knows in the worktree's repository (the opened project, a recent one,
   * or a Session's), which every action on the worktree runs from. Not always the main checkout.
   */
  readonly projectPath: string
  readonly branch: string | null
  /** Recorded by this profile as a managed Workspace. */
  readonly managed: boolean
  readonly sessions: readonly WorktreeInventorySession[]
  readonly blockers: readonly WorktreeRemovalBlocker[]
  readonly uncommittedChangeCount: number | null
  readonly unpublishedCommitCount: number | null
  /** The latest Archive time when every Session working in it is archived; null otherwise. */
  readonly archivedAt: number | null
  readonly cleanupFailure?: WorktreeCleanupFailure
  readonly group: WorktreeInventoryGroup
  /** What a removal would end or lose; empty for a worktree that is safe to remove. */
  readonly attention: readonly WorktreeAttention[]
  readonly automaticRemoval: AutomaticWorktreeRemovalDecision
  /**
   * Reclaimable space already cached in the Session Host, when known. Settings > Worktrees uses
   * this immediately instead of firing a `worktrees:measure` call for every row.
   */
  readonly reclaimableSpace?: WorktreeReclaimableSpace
}

export interface WorktreeInventoryProject {
  /** The main checkout. */
  readonly projectPath: string
  readonly name: string
  /** The project open in the app. */
  readonly opened: boolean
}

export interface WorktreeInventoryOptions {
  /** Force a fresh live inventory scan and re-measure Reclaimable space in the background. */
  readonly refresh?: boolean
}

export interface WorktreeInventory {
  readonly projects: readonly WorktreeInventoryProject[]
  readonly entries: readonly WorktreeInventoryEntry[]
  /** Projects or checks that could not be read; the rest of the list is still accurate. */
  readonly problems: readonly string[]
  /** When the Host computed this snapshot, when served from the background warm cache. */
  readonly cachedAt?: number
  /** True while the Host is refreshing the inventory or re-measuring space in the background. */
  readonly refreshing?: boolean
}

/** Reclaimable space (CONTEXT.md) of one worktree. */
export interface WorktreeReclaimableSpace {
  readonly path: string
  readonly reclaimableBytes: number
  readonly measuredAt: number
}

/**
 * `worktrees:measure` for a worktree Git no longer lists: removed before its measurement started
 * or while it waited behind others. Settings > Worktrees reads its list again on this answer,
 * which drops the row, and keeps the answer for no time. Until the list is back the row says
 * "Size unknown".
 */
export interface WorktreeNoLongerRegistered {
  readonly path: string
  readonly registered: false
}

export type WorktreeMeasurement = WorktreeReclaimableSpace | WorktreeNoLongerRegistered

/** `worktrees:archive-and-remove`: archive every Session working in it, then remove it. */
export type WorktreeArchiveAndRemovePayload = SchemaType<
  typeof worktreeArchiveAndRemovePayloadSchema
>

export interface AutomaticWorktreeRemovalRemoved {
  readonly path: string
  readonly projectPath: string
  readonly branch: string | null
  readonly sessionTitles: readonly string[]
  /** From the last measurement; null when it had not been measured. */
  readonly reclaimableBytes: number | null
}

export interface AutomaticWorktreeRemovalFailure {
  readonly path: string
  readonly projectPath: string
  readonly message: string
}

/** One pass of Automatic worktree removal. */
export interface AutomaticWorktreeRemovalRun {
  readonly id: string
  readonly startedAt: number
  readonly finishedAt: number
  /** The rule's days when it ran; a number, so a record outlives a change to the choices. */
  readonly archivedDays: number
  readonly removed: readonly AutomaticWorktreeRemovalRemoved[]
  readonly failed: readonly AutomaticWorktreeRemovalFailure[]
}

export interface AutomaticWorktreeRemovalLog {
  /** When the rule last checked, whether or not it found anything; null before the first check. */
  readonly lastCheckedAt: number | null
  /** Runs that removed or failed to remove something, newest first. */
  readonly runs: readonly AutomaticWorktreeRemovalRun[]
  /**
   * Runs that removed something and have not been announced, newest first. One notice covers
   * them all; acknowledging the newest marks every older one announced too.
   */
  readonly unannouncedRunIds: readonly string[]
}
