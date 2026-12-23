import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import type { SessionQueryResponse } from '@shared/types/session-query'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import {
  SessionWorktreeActions,
  type SessionWorktreeRequest,
} from '../ports/session-worktree-actions'

/**
 * Runs one Hive worktree action when the runtime provides them. Session Control does not require
 * the services they use, so runtimes and tests without them keep every other command as it was.
 */
export function withSessionWorktreeActions<A>(
  action: (actions: SessionWorktreeActions['Service']) => Effect.Effect<A, unknown>,
) {
  return Effect.serviceOption(SessionWorktreeActions).pipe(
    Effect.flatMap((actions) =>
      Option.isSome(actions)
        ? action(actions.value)
        : Effect.fail(new Error('This Session Host cannot list, remove or recreate worktrees.')),
    ),
  )
}

/** `worktree-remove`, admitted: one step a caller that goes away cannot stop half-way. */
export function dispatchWorktreeRemoval(request: SessionWorktreeRequest<'worktree-remove'>) {
  return withSessionWorktreeActions((actions) => actions.remove(request)).pipe(
    Effect.map((response) => ({ contract: 'session-control-v2', response }) as const),
    Effect.uninterruptible,
  )
}

/**
 * The response to `worktrees-list`, which reads the worktree inventory rather than the Session
 * catalog, to run once its caller is authorized; undefined for any other query.
 */
export function worktreesListQueryResponse(
  payload: Extract<LocalSessionCommandPayload, { contract: 'session-query-v2' }>,
) {
  const query = payload.request.query
  if (query.operation !== 'worktrees-list') return undefined
  return withSessionWorktreeActions((actions) => actions.list(query)).pipe(
    Effect.map((outcome) => {
      const response: SessionQueryResponse = {
        contractVersion: payload.request.contractVersion,
        requestId: payload.request.requestId,
        outcome,
      }
      return { contract: 'session-query-v2', response } as const
    }),
  )
}
