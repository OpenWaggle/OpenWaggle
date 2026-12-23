/**
 * ParallelWaggleWorkspaces port: the Git facts and snapshots a Parallel Waggle group needs from a
 * project and from its members' worktrees (ADR 0100). Every read answers `null` instead of failing
 * when the folder is not measurable (no Git, no commit, a missing folder).
 */
import type { SessionId } from '@shared/types/brand'
import type { ParallelWaggleDiffStats } from '@shared/types/parallel-waggle'
import { Context, type Effect } from 'effect'

/** Where the Attempts start: the branch HEAD names (null when detached) and its commit. */
export interface ParallelWaggleBase {
  readonly ref: string | null
  readonly commit: string
}

/**
 * A member's worktree as a commit: its tree holds every file of the worktree (untracked ones
 * too), and its parent is the group's base commit, so `git diff <base> <ref>` is the member's work.
 */
export interface ParallelWaggleSnapshot {
  /** The hidden ref that keeps the commit; `parallelWaggleSnapshotRef(sessionId)`. */
  readonly ref: string
  readonly commit: string
  /** False when the worktree's files equal the base commit's. */
  readonly hasChanges: boolean
}

export type ParallelWaggleDiffRead =
  | { readonly status: 'read'; readonly text: string }
  /** The diff is longer than `maxChars`; it was not read whole. */
  | { readonly status: 'too-large' }

export interface ParallelWaggleWorkspacesShape {
  readonly resolveBase: (projectPath: string) => Effect.Effect<ParallelWaggleBase | null>
  /** Lines and files `workingPath` changed against `baseCommit`, committed or not; null when unknown. */
  readonly diffStats: (input: {
    readonly workingPath: string
    readonly baseCommit: string
  }) => Effect.Effect<ParallelWaggleDiffStats | null>
  /** Anchors a snapshot of `workingPath` for the Session; null when it cannot be taken. */
  readonly snapshot: (input: {
    readonly workingPath: string
    readonly sessionId: SessionId
    readonly baseCommit: string
  }) => Effect.Effect<ParallelWaggleSnapshot | null>
  /** The unified diff from `baseCommit` to a snapshot, or `too-large` past `maxChars`. */
  readonly readDiff: (input: {
    readonly projectPath: string
    readonly baseCommit: string
    readonly snapshotCommit: string
    readonly maxChars: number
  }) => Effect.Effect<ParallelWaggleDiffRead | null>
  /**
   * Removes a managed worktree. Without `force` Git refuses one with changes, and the answer says
   * why. With it the caller has already snapshotted the changes it would lose.
   */
  readonly removeWorktree: (input: {
    readonly projectPath: string
    readonly worktreePath: string
    readonly force: boolean
  }) => Effect.Effect<
    { readonly removed: true } | { readonly removed: false; readonly reason: string }
  >
}

export class ParallelWaggleWorkspaces extends Context.Service<
  ParallelWaggleWorkspaces,
  ParallelWaggleWorkspacesShape
>()('@openwaggle/ParallelWaggleWorkspaces') {}
