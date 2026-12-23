import type {
  SessionControlMutationCommand,
  SessionControlMutationRequest,
  SessionControlMutationResponse,
} from '@shared/types/session-control'
import type { SessionQuery } from '@shared/types/session-query'
import type { WorktreesListQueryOutcome } from '@shared/types/session-worktree-query'
import { Context, type Effect } from 'effect'

/** A Session Control request for one worktree command. */
export type SessionWorktreeRequest<
  Operation extends Extract<
    SessionControlMutationCommand['operation'],
    'worktree-remove' | 'worktree-recreate'
  >,
> = Omit<SessionControlMutationRequest, 'command'> & {
  readonly command: Extract<SessionControlMutationCommand, { operation: Operation }>
}

export interface SessionWorktreeActionsShape {
  /** `worktrees-list`: one project's worktrees from the worktree inventory. */
  readonly list: (
    query: Extract<SessionQuery, { readonly operation: 'worktrees-list' }>,
  ) => Effect.Effect<WorktreesListQueryOutcome, unknown>
  /** `worktree-remove`: only a worktree the inventory finds Safe to remove, never with force. */
  readonly remove: (
    request: SessionWorktreeRequest<'worktree-remove'>,
  ) => Effect.Effect<SessionControlMutationResponse, unknown>
  /** `worktree-recreate`: a Session's managed worktree, only when nothing is at its path. */
  readonly recreate: (
    request: SessionWorktreeRequest<'worktree-recreate'>,
  ) => Effect.Effect<SessionControlMutationResponse, unknown>
}

/**
 * The Hive's worktree actions (ADR 0053), on the services Settings > Worktrees uses. Session
 * Control looks it up with `Effect.serviceOption`, so a runtime that does not provide it answers
 * the actions as unavailable and keeps every other command as it was.
 */
export class SessionWorktreeActions extends Context.Service<
  SessionWorktreeActions,
  SessionWorktreeActionsShape
>()('@openwaggle/SessionWorktreeActions') {}
