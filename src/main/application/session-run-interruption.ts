import type { SessionId } from '@shared/types/brand'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import {
  APP_UPDATE_CALLER_ID,
  HOST_RESTART_CALLER_ID,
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

/** Tries to stop each active Session's Run as the caller, and returns the causes that failed. */
function interruptEachActiveSession(interruptCallerId: InProcessInterruptCallerId) {
  return Effect.gen(function* () {
    const activities = yield* listHostUiActiveActivities()
    const sessionIds = new Set(activities.map((activity) => activity.sessionId))
    const failures = yield* Effect.forEach(
      sessionIds,
      (sessionId) =>
        interruptSessionRun(sessionId, interruptCallerId).pipe(
          Effect.as(undefined),
          Effect.catchCause((cause) =>
            Effect.sync(() => {
              logger.warn('Could not interrupt a Run', { sessionId, cause: Cause.pretty(cause) })
              return cause
            }),
          ),
        ),
      { concurrency: 'unbounded' },
    )
    return failures.filter((failure) => failure !== undefined)
  })
}

/**
 * Stops every active run and standalone compaction this Session Host owns, through normal
 * cancellation, so each ends as interrupted. One Session that cannot be stopped does not keep the
 * others running. The Host stops them itself as it shuts down, so no Run counts as stopped by a
 * client.
 */
export function interruptAllSessionRuns() {
  return interruptEachActiveSession(HOST_SHUTDOWN_CALLER_ID).pipe(Effect.asVoid)
}

/**
 * Restart now on an update: every active Run stops as the app's update (#667). It fails when one
 * could not be stopped, after trying the rest, so the update does not install over a Run that
 * still works.
 */
export function interruptAllSessionRunsForUpdate() {
  return interruptEachActiveSession(APP_UPDATE_CALLER_ID).pipe(
    Effect.flatMap((failures) =>
      failures.length === 0
        ? Effect.void
        : Effect.fail(
            new Error(
              `Could not stop ${failures.length === 1 ? '1 agent run' : `${failures.length} agent runs`} for the update.`,
            ),
          ),
    ),
  )
}

/**
 * A Session Host restart (ADR 0109): every active Run stops at once as the restart, so its
 * transcript says the restart stopped it. The Host already drains, so no Worker update or queued
 * Follow-up starts a Run in their place; a Run that cannot be stopped ends at the drain deadline.
 */
export function interruptAllSessionRunsForRestart() {
  return interruptEachActiveSession(HOST_RESTART_CALLER_ID).pipe(Effect.asVoid)
}
