import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { SessionWorktreeActions } from '../ports/session-worktree-actions'
import {
  listProjectWorktrees,
  recreateSessionWorktree,
  removeProjectWorktree,
} from './session-worktree-actions'

type WorktreeActionServices =
  | Effect.Services<ReturnType<typeof listProjectWorktrees>>
  | Effect.Services<ReturnType<typeof removeProjectWorktree>>
  | Effect.Services<ReturnType<typeof recreateSessionWorktree>>

/** The Hive's worktree actions on the services of the runtime that builds this layer. */
export const SessionWorktreeActionsLive = Layer.effect(
  SessionWorktreeActions,
  Effect.gen(function* () {
    const context = yield* Effect.context<WorktreeActionServices>()
    return SessionWorktreeActions.of({
      list: (query) => listProjectWorktrees(query).pipe(Effect.provide(context)),
      remove: (request) => removeProjectWorktree(request).pipe(Effect.provide(context)),
      recreate: (request) => recreateSessionWorktree(request).pipe(Effect.provide(context)),
    })
  }),
)
