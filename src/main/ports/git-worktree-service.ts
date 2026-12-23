import type {
  GitWorktreeCreatePayload,
  GitWorktreeListResult,
  GitWorktreeMutationResult,
  GitWorktreeRemovePayload,
} from '@shared/types/git'
import { Context, type Effect } from 'effect'

/**
 * `linked`: the top folder of a finished linked worktree of the repository, whose git dir was
 * registered for that folder. `locked`: such a worktree whose `git worktree add` has not finished,
 * or that someone locked. `not-a-worktree`: anything else, such as a plain folder, a folder inside
 * a worktree, or a copy of another worktree.
 */
export type LinkedWorktreeCheck = 'linked' | 'locked' | 'not-a-worktree'

export interface GitWorktreeServiceShape {
  readonly create: (
    projectPath: string,
    payload: GitWorktreeCreatePayload,
  ) => Effect.Effect<GitWorktreeMutationResult>
  readonly remove: (
    projectPath: string,
    payload: GitWorktreeRemovePayload,
  ) => Effect.Effect<GitWorktreeMutationResult>
  readonly validateRemoval: (
    projectPath: string,
    payload: GitWorktreeRemovePayload,
  ) => Effect.Effect<GitWorktreeMutationResult>
  readonly inspectLinkedWorktree: (
    projectPath: string,
    candidatePath: string,
  ) => Effect.Effect<LinkedWorktreeCheck, Error>
  /** Every worktree of the repository, as `git worktree list` reports them. */
  readonly list: (projectPath: string) => Effect.Effect<GitWorktreeListResult>
  /** Commits on a worktree's HEAD that no remote-tracking ref has; null when unknown. */
  readonly countUnpublishedCommits: (worktreePath: string) => Effect.Effect<number | null>
  /**
   * Changed, staged and untracked entries of the worktree's own (ignored files, and a submodule
   * whose only change is inside it, excluded); null when unknown.
   */
  readonly countUncommittedChanges: (worktreePath: string) => Effect.Effect<number | null>
  /**
   * Why removing the worktree without force would refuse it for its submodules' work, from the
   * check removal itself runs, naming the submodule; null when it would not. Only a worktree with
   * a submodule checked out is ever refused here: one without is left to Git, whose refusals the
   * counts above show.
   */
  readonly checkSubmoduleRemoval: (worktreePath: string) => Effect.Effect<string | null>
  /**
   * Puts OpenWaggle's Session lock on a worktree that is there and has no lock (ADR 0104), so a
   * plain `git worktree remove` refuses it. A person's lock and a missing folder are left alone.
   */
  readonly ensureSessionWorktreeLocked: (
    projectPath: string,
    worktreePath: string,
  ) => Effect.Effect<void>
  /** The checkout the running app was started from (a development build), or null. */
  readonly applicationCheckout: () => Effect.Effect<string | null>
}

export class GitWorktreeService extends Context.Service<
  GitWorktreeService,
  GitWorktreeServiceShape
>()('@openwaggle/GitWorktreeService') {}
