import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as SqlClient from 'effect/sql/SqlClient'
import { createLogger } from '../logger'
import {
  SessionWorkspaceHandoffPreparationError,
  SessionWorkspaceHandoffService,
} from '../ports/session-workspace-handoff-service'
import { loadWorkspaceHandoff, WORKSPACE_HANDOFF_UNAVAILABLE } from './git/workspace-handoff-module'

const logger = createLogger('workspace-handoff')

/** Why the handoff module could not be loaded, as the sentence a person sees, with the cause. */
function unavailable(cause: unknown) {
  return new Error(WORKSPACE_HANDOFF_UNAVAILABLE, { cause })
}

/**
 * The Workspace handoff service. Its code is the emitted handoff module, loaded on the first call
 * (workspace-handoff-module.ts), so no process reads or compiles it at startup; the service is
 * built over the same database client every call.
 *
 * A module that cannot be loaded (a damaged install) moves nothing and says so: preparing and
 * applying are refused with the sentence, before anything is written, so the target needs no
 * rollback; a rollback fails with it; completing logs it and leaves the snapshot refs, which
 * nothing reads.
 */
export const GitSessionWorkspaceHandoffServiceLive = Layer.effect(
  SessionWorkspaceHandoffService,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const loaded = Effect.tryPromise({
      try: () => loadWorkspaceHandoff(),
      catch: unavailable,
    }).pipe(Effect.map((handoff) => handoff.gitSessionWorkspaceHandoffService(sql)))
    const refused = (code: SessionWorkspaceHandoffPreparationError['code']) => (error: Error) =>
      new SessionWorkspaceHandoffPreparationError({ code, cause: error, targetUntouched: true })
    return SessionWorkspaceHandoffService.of({
      prepare: (input) =>
        loaded.pipe(
          Effect.mapError(refused('workspace_snapshot_failed')),
          Effect.flatMap((service) => service.prepare(input)),
        ),
      apply: (prepared) =>
        loaded.pipe(
          Effect.mapError(refused('workspace_target_transfer_failed')),
          Effect.flatMap((service) => service.apply(prepared)),
        ),
      rollback: (prepared) => Effect.flatMap(loaded, (service) => service.rollback(prepared)),
      complete: (prepared, committed) =>
        loaded.pipe(
          Effect.flatMap((service) => service.complete(prepared, committed)),
          Effect.catch((error) =>
            Effect.sync(() => {
              logger.warn('Could not release the snapshots of a Workspace handoff', {
                projectPath: prepared.projectPath,
                error: error.message,
              })
            }),
          ),
        ),
    })
  }),
)
