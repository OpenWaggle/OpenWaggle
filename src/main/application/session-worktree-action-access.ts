import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import type { SessionQueryResponse } from '@shared/types/session-query'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import {
  loadWorkspaceHandoff,
  WORKTREE_ACTIONS_UNAVAILABLE,
} from '../adapters/git/workspace-handoff-module'
import {
  SessionWorktreeActions,
  type SessionWorktreeRequest,
} from '../ports/session-worktree-actions'
import type * as Actions from './session-worktree-actions'

type WorktreeActionServices =
  | Effect.Services<ReturnType<typeof Actions.listProjectWorktrees>>
  | Effect.Services<ReturnType<typeof Actions.removeProjectWorktree>>
  | Effect.Services<ReturnType<typeof Actions.recreateSessionWorktree>>

/**
 * The actions (session-worktree-actions.ts), loaded on the first one. A built app keeps them in
 * the Workspace handoff module, so no process reads them at startup. They load only after the
 * caller is authorized, inside the action's own step, and a module that cannot be loaded fails
 * the action with what happened: nothing is listed, removed or recreated.
 */
const loadActions = Effect.tryPromise({
  try: () => loadWorkspaceHandoff(),
  catch: (cause) => new Error(WORKTREE_ACTIONS_UNAVAILABLE, { cause }),
})

/** The Hive's worktree actions on the services of the runtime that builds this layer. */
export const SessionWorktreeActionsLive = Layer.effect(
  SessionWorktreeActions,
  Effect.gen(function* () {
    const context = yield* Effect.context<WorktreeActionServices>()
    return SessionWorktreeActions.of({
      list: (query) =>
        loadActions.pipe(
          Effect.flatMap((actions) => actions.listProjectWorktrees(query)),
          Effect.provide(context),
        ),
      remove: (request) =>
        loadActions.pipe(
          Effect.flatMap((actions) => actions.removeProjectWorktree(request)),
          Effect.provide(context),
        ),
      recreate: (request) =>
        loadActions.pipe(
          Effect.flatMap((actions) => actions.recreateSessionWorktree(request)),
          Effect.provide(context),
        ),
    })
  }),
)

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
