import type { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { DesktopServiceBroker } from '../ports/desktop-service-broker'
import { TerminalService } from '../ports/terminal-service'
import { withSessionActionRelease } from './action-workspace-release'
import {
  acquireSessionRemovalAdmission,
  cancelSessionRuns,
  waitForSessionRuns,
} from './active-session-runs'
import { lendSessionAttachmentTransitionToRemovedSessionRuns } from './session-attachment-cleanup'
import { runSessionRemovalHooks } from './session-removal-hooks'
import { refuseOwnerWithTerminalsInDoubt } from './terminals-in-doubt'

const SESSION_REMOVAL_SETTLE_TIMEOUT_MS = 30_000

function toError(error: unknown) {
  return error instanceof Error ? error : new Error(String(error))
}

/**
 * Hold Host writer admission, the desktop's durable fence for its browser tabs and the Host's own
 * terminal fence until mutation settles. `admit` runs inside the fences, before any terminal,
 * browser, or service teardown, so it can refuse (by failing) on desktop state that no new
 * admission can add while it is checked. Terminals a stopped Host left in doubt refuse it too.
 */
export function withSessionDesktopRemoval<A, E, R, AE = never, AR = never>(
  sessionId: SessionId,
  operation: Effect.Effect<A, E, R>,
  intent: 'archive' | 'delete' = 'archive',
  admit: Effect.Effect<void, AE, AR> = Effect.void,
) {
  return Effect.acquireUseRelease(
    Effect.try({ try: () => acquireSessionRemovalAdmission(sessionId), catch: toError }),
    (admission) =>
      Effect.gen(function* () {
        yield* Effect.sync(() => cancelSessionRuns(sessionId))
        const settled = yield* lendSessionAttachmentTransitionToRemovedSessionRuns({
          sessionId,
          effect: Effect.tryPromise({
            try: () => waitForSessionRuns(sessionId, SESSION_REMOVAL_SETTLE_TIMEOUT_MS),
            catch: toError,
          }),
        })
        if (!settled) {
          return yield* Effect.fail(
            new Error(
              `Session work did not stop within ${String(SESSION_REMOVAL_SETTLE_TIMEOUT_MS)} ms. The session was left unchanged.`,
            ),
          )
        }
        return yield* Effect.acquireUseRelease(
          Effect.try({ try: () => admission.reserveTreeMutation(), catch: toError }),
          () =>
            Effect.gen(function* () {
              const terminals = yield* TerminalService
              const desktop = yield* DesktopServiceBroker
              const scope = { kind: 'owner', ownerKey: sessionId } as const
              return yield* desktop.runWithMutationFence(
                scope,
                terminals.runWithMutationFence(
                  scope,
                  Effect.gen(function* () {
                    yield* admit
                    yield* refuseOwnerWithTerminalsInDoubt(sessionId)
                    yield* terminals.closeAllForOwner(sessionId, false)
                    // MCP servers hold hundreds of MB per Session; an archived Session needs none.
                    yield* runSessionRemovalHooks(sessionId)
                    yield* desktop.execute({
                      service: 'browser',
                      operation: 'deleteOwner',
                      ownerKey: sessionId,
                    })
                    return yield* withSessionActionRelease(sessionId, operation, 'before', intent)
                  }),
                ),
              )
            }),
          (writer) => Effect.sync(writer.release),
        )
      }),
    (admission) => Effect.sync(admission.release),
  )
}
