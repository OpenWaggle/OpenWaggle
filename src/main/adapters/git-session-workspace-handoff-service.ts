import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as SqlClient from 'effect/sql/SqlClient'
import { SessionWorkspaceHandoffService } from '../ports/session-workspace-handoff-service'
import { loadWorkspaceHandoff } from './git/workspace-handoff-module'

function loadFailure(cause: unknown) {
  return cause instanceof Error ? cause : new Error(String(cause))
}

/**
 * The Workspace handoff service. Its code is the emitted handoff module, loaded on the first call
 * (workspace-handoff-module.ts), so no process reads or compiles it at startup; the service is
 * built over the same database client every call.
 */
export const GitSessionWorkspaceHandoffServiceLive = Layer.effect(
  SessionWorkspaceHandoffService,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const loaded = Effect.tryPromise({
      try: () => loadWorkspaceHandoff(),
      catch: loadFailure,
    }).pipe(Effect.map((handoff) => handoff.gitSessionWorkspaceHandoffService(sql)))
    return SessionWorkspaceHandoffService.of({
      prepare: (input) => Effect.flatMap(loaded, (service) => service.prepare(input)),
      apply: (prepared) => Effect.flatMap(loaded, (service) => service.apply(prepared)),
      rollback: (prepared) => Effect.flatMap(loaded, (service) => service.rollback(prepared)),
      complete: (prepared, committed) =>
        Effect.flatMap(Effect.orDie(loaded), (service) => service.complete(prepared, committed)),
    })
  }),
)
