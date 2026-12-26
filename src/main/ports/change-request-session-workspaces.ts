import type { SessionId } from '@shared/types/brand'
import * as Context from 'effect/Context'
import type * as Effect from 'effect/Effect'
import type { SessionControlRepositoryError } from '../errors'

/*
 * What the Pull requests page reads and writes of the Sessions that link a request and their
 * Workspaces (issue #702, ADR 0108): who links each request, which branch a folder has checked
 * out, and the worktree Work on this names. It loads with the pull request tools' module, which
 * binds it over the Host's database and Git.
 */

/** One Session that links a request, as the Pull requests page's rows name it. */
export interface ChangeRequestLinkingSession {
  readonly key: string
  readonly sessionId: SessionId
  readonly title: string
  readonly projectPath: string | null
  readonly archived: boolean
  readonly watching: boolean
  /** The request's provider and number, which name a fork's local branch. */
  readonly provider: string | null
  readonly number: number | null
  /** The request's head branch as the link's snapshot last read it, or null before a read. */
  readonly headRef: string | null
  /**
   * The folder the Session works in: its ready Workspace, or its project's checkout when it has
   * none. Null for a Chat folder or a worktree that is not ready (not born yet, missing, going).
   */
  readonly checkoutPath: string | null
}

/** The Session Work on this already started for a request, and its worktree's branch. */
export interface StartedWorktreeSession {
  readonly sessionId: SessionId
  readonly branch: string
  /**
   * The worktree is pending and still on the name it was born with (`ow/session-<workspace>`):
   * Work on this names it after the request's branch instead of starting another Session.
   */
  readonly unnamed: boolean
}

export interface ChangeRequestSessionWorkspacesShape {
  /** The Sessions that link each of `keys`, latest link first. */
  readonly linking: (
    keys: readonly string[],
  ) => Effect.Effect<readonly ChangeRequestLinkingSession[], SessionControlRepositoryError>
  /** The branch a folder has checked out, or null (detached, missing, not Git). */
  readonly checkoutBranch: (folder: string) => Promise<string | null>
  /** Names a Session's pending managed worktree's branch; false once it is not pending. */
  readonly nameWorktreeBranch: (input: {
    readonly sessionId: SessionId
    readonly branch: string
  }) => Effect.Effect<boolean, SessionControlRepositoryError>
  /**
   * The unarchived Session of `projectPath` whose live managed worktree is named after one of
   * `branches`, or after one of `linkedBranches` when it links `requestKey`, or is pending on its
   * born name when it links `requestKey`; the one linking `requestKey` first, null when none.
   */
  readonly startedWorktreeSession: (input: {
    readonly requestKey: string | null
    readonly projectPath: string
    readonly branches: readonly string[]
    readonly linkedBranches: readonly string[]
  }) => Effect.Effect<StartedWorktreeSession | null, SessionControlRepositoryError>
}

export class ChangeRequestSessionWorkspaces extends Context.Service<
  ChangeRequestSessionWorkspaces,
  ChangeRequestSessionWorkspacesShape
>()('@openwaggle/ChangeRequestSessionWorkspaces') {}
