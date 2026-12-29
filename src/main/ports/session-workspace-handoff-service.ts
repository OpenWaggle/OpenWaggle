import { Context, type Effect } from 'effect'
import * as Data from 'effect/Data'
import type { SessionOrganizationRequest } from './session-organization-repository'

export interface DeferredWorkspaceHandoff {
  readonly transfer: 'deferred-new-worktree'
  readonly workspaceId: string
  readonly projectPath: string
  readonly workingPath: string
  readonly worktreeBranch: string
  readonly sourceHead: string
  readonly snapshotRef: string
}

export interface DeferredExistingWorkspaceHandoff {
  readonly transfer: 'deferred-existing'
  readonly workspaceId: string
  readonly projectPath: string
  readonly sourceWorkingPath: string
  readonly workingPath: string
  readonly sourceHead: string
  readonly snapshotRef: string
  readonly targetSnapshotRef: string
}

export interface ReleaseSourceWorkspaceHandoff {
  readonly transfer: 'release-source'
  readonly workspaceId: string
  readonly projectPath: string
  readonly snapshotRef: string
}

export interface ReleaseExistingWorkspaceHandoffRefs {
  readonly transfer: 'release-existing-refs'
  readonly projectPath: string
  readonly snapshotRef: string
  readonly targetSnapshotRef: string
}

export type PreparedWorkspaceHandoff =
  | DeferredWorkspaceHandoff
  | DeferredExistingWorkspaceHandoff
  | ReleaseSourceWorkspaceHandoff
  | ReleaseExistingWorkspaceHandoffRefs

export class SessionWorkspaceHandoffPreparationError extends Data.TaggedError(
  'SessionWorkspaceHandoffPreparationError',
)<{
  readonly code:
    | 'workspace_snapshot_failed'
    | 'workspace_base_ref_mismatch'
    | 'workspace_target_transfer_failed'
    /** A submodule the handoff cannot carry safely; the cause's message names it and says why. */
    | 'workspace_submodule_refused'
    /** Another OpenWaggle process kept the repository's mutation lock; the cause's message names it. */
    | 'workspace_repository_busy'
  readonly cause: unknown
  /**
   * Set by `apply` when it refused before its first write: the target Workspace is as it was, so
   * there is nothing to roll back.
   */
  readonly targetUntouched?: boolean
}> {}

export interface SessionWorkspaceHandoffServiceShape {
  readonly prepare: (input: {
    readonly callerId: string
    readonly request: SessionOrganizationRequest & {
      readonly command: Extract<SessionOrganizationRequest['command'], { operation: 'handoff' }>
    }
    readonly configuredWorktreesRoot?: string | null
  }) => Effect.Effect<PreparedWorkspaceHandoff | undefined, Error>
  readonly apply: (prepared: PreparedWorkspaceHandoff) => Effect.Effect<void, Error>
  readonly rollback: (prepared: PreparedWorkspaceHandoff) => Effect.Effect<void, Error>
  readonly complete: (prepared: PreparedWorkspaceHandoff, committed: boolean) => Effect.Effect<void>
}

export class SessionWorkspaceHandoffService extends Context.Service<
  SessionWorkspaceHandoffService,
  SessionWorkspaceHandoffServiceShape
>()('@openwaggle/SessionWorkspaceHandoffService') {}
