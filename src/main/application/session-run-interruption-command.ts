import type { SessionId } from '@shared/types/brand'
import type { LocalSessionCallerIdentity } from '@shared/types/local-session-profile'
import type {
  LocalSessionCommandPayload,
  LocalSessionCommandResult,
} from '@shared/types/local-session-protocol'
import { SESSION_CONTROL_CONTRACT_VERSION } from '@shared/types/session-control'
import { SESSION_QUERY_CONTRACT_VERSION } from '@shared/types/session-query'
import * as Effect from 'effect/Effect'
import type { InProcessInterruptCallerId } from '../domain/session-control/root-session-project-reach'

/**
 * How a caller reaches the Session Host: the Host dispatches in its own process, the desktop
 * window relays (A-F5), so this module imports neither dispatcher.
 */
export type SessionCommandDispatch<E, R> = (input: {
  readonly caller: LocalSessionCallerIdentity
  readonly payload: LocalSessionCommandPayload
}) => Effect.Effect<LocalSessionCommandResult, E, R>

/**
 * Stops a Session's active run, or its standalone compaction, through the Session Host. The
 * desktop user stops it unless `interruptCallerId` names another caller, such as the Host itself
 * as it shuts down.
 */
export function interruptSessionRunThrough<E, R>(
  dispatchLocalSessionCommand: SessionCommandDispatch<E, R>,
  sessionId: SessionId,
  interruptCallerId: InProcessInterruptCallerId = 'gui:local-user',
) {
  return Effect.gen(function* () {
    const statusResult = yield* dispatchLocalSessionCommand({
      caller: { callerId: 'gui:local-user' },
      payload: {
        contract: 'session-query-v2',
        request: {
          contractVersion: SESSION_QUERY_CONTRACT_VERSION,
          requestId: globalThis.crypto.randomUUID(),
          query: { operation: 'status', sessionId },
        },
      },
    })
    if (
      statusResult.contract !== 'session-query-v2' ||
      statusResult.response.outcome.operation !== 'status' ||
      'error' in statusResult.response.outcome
    ) {
      return
    }
    if (statusResult.response.outcome.activeRunId) {
      yield* dispatchLocalSessionCommand({
        caller: { callerId: interruptCallerId },
        payload: {
          contract: 'session-control-v2',
          request: {
            contractVersion: SESSION_CONTROL_CONTRACT_VERSION,
            requestId: globalThis.crypto.randomUUID(),
            idempotencyKey: globalThis.crypto.randomUUID(),
            command: {
              operation: 'interrupt',
              sessionId,
              expectedRunId: statusResult.response.outcome.activeRunId,
            },
          },
        },
      })
      return
    }
    const requestId = globalThis.crypto.randomUUID()
    const cancellation = yield* dispatchLocalSessionCommand({
      caller: { callerId: 'gui:local-user' },
      payload: {
        contract: 'local-compaction-cancel-v1',
        request: { requestId, sessionId },
      },
    })
    if (
      cancellation.contract !== 'local-compaction-cancel-v1' ||
      cancellation.response.requestId !== requestId ||
      cancellation.response.sessionId !== sessionId
    ) {
      return yield* Effect.fail(
        new Error('Session Host returned an invalid compaction cancellation response.'),
      )
    }
  })
}

/**
 * How the Session Host stops every active Run for an update the person chose to install now
 * (Restart now, #667). The Host's bootstrap registers it, because stopping a Run dispatches a
 * Session Control command and the Host UI dispatcher that answers the window's request cannot
 * import the command dispatcher that imports it.
 */
let interruptRunsForUpdate: (() => Promise<void>) | undefined

export function registerUpdateRunInterruption(interrupt: () => Promise<void>) {
  interruptRunsForUpdate = interrupt
}

export function interruptSessionRunsForUpdate() {
  const interrupt = interruptRunsForUpdate
  if (!interrupt) {
    return Effect.fail(new Error('This Session Host cannot stop Runs for an update yet.'))
  }
  return Effect.tryPromise({
    try: interrupt,
    catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
  })
}
