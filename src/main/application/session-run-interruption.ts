import type { SessionId } from '@shared/types/brand'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import {
  APP_UPDATE_CALLER_ID,
  HOST_SHUTDOWN_CALLER_ID,
  type InProcessInterruptCallerId,
} from '../domain/session-control/root-session-project-reach'
import { createLogger } from '../logger'
import { listHostUiActiveActivities } from './host-ui-agent-operation'
import { dispatchLocalSessionCommand } from './local-session-command-dispatcher'
import { interruptSessionRunThrough } from './session-run-interruption-command'

const logger = createLogger('session-run-interruption')

type HostDispatch = ReturnType<typeof dispatchLocalSessionCommand>

/** Stops a Session's active run, or its standalone compaction, in this Session Host. */
export function interruptSessionRun(
  sessionId: SessionId,
  interruptCallerId?: InProcessInterruptCallerId,
) {
  return interruptSessionRunThrough<Effect.Error<HostDispatch>, Effect.Services<HostDispatch>>(
    dispatchLocalSessionCommand,
    sessionId,
    interruptCallerId,
  )
}

/**
 * Stops every active run and standalone compaction this Session Host owns, through normal
 * cancellation, so each ends as interrupted. One Session that cannot be stopped does not keep the
 * others running. By default the Host stops them itself as it shuts down, so no Run counts as
 * stopped by a client; Restart now on an update stops them as the app's update (#667).
 */
export function interruptAllSessionRuns(
  interruptCallerId:
    | typeof HOST_SHUTDOWN_CALLER_ID
    | typeof APP_UPDATE_CALLER_ID = HOST_SHUTDOWN_CALLER_ID,
) {
  return Effect.gen(function* () {
    const activities = yield* listHostUiActiveActivities()
    const sessionIds = new Set(activities.map((activity) => activity.sessionId))
    yield* Effect.forEach(
      sessionIds,
      (sessionId) =>
        interruptSessionRun(sessionId, interruptCallerId).pipe(
          Effect.catchCause((cause) =>
            Effect.sync(() =>
              logger.warn('Could not interrupt a Run', { sessionId, cause: Cause.pretty(cause) }),
            ),
          ),
        ),
      { concurrency: 'unbounded', discard: true },
    )
  })
}

/** Restart now on an update: every active Run stops as the app's update (#667). */
export function interruptAllSessionRunsForUpdate() {
  return interruptAllSessionRuns(APP_UPDATE_CALLER_ID)
}
