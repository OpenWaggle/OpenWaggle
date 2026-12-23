import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import { loadGithubChangeRequests } from '../adapters/source-control/github-change-requests/github-change-requests-module'
import { onChangeRequestWatchStarted } from '../application/change-request-watch'
import { createLogger } from '../logger'
import { changeRequestService } from '../services/source-control/change-request-service-runtime'
import { deliverChangeRequestWatchWake } from './change-request-watch-delivery'
import {
  CHANGE_REQUEST_WATCH_TICK_MS,
  createChangeRequestWatchPoller,
} from './change-request-watch-poller'

const logger = createLogger('change-request-watch')

type PollerDependencies =
  | Effect.Services<ReturnType<typeof deliverChangeRequestWatchWake>>
  | Effect.Services<ReturnType<typeof createChangeRequestWatchPoller<never>>['tick']>

/**
 * Runs the Change request watch poller in the Session Host (`change-request-watch-poller.ts`):
 * a tick every `CHANGE_REQUEST_WATCH_TICK_MS`, and one as soon as a watch starts, so its first
 * read does not wait. A tick that fails is logged; the next one tries again.
 */
export const runChangeRequestWatchesBackground = Effect.gen(function* () {
  const context = yield* Effect.context<PollerDependencies>()
  const poller = createChangeRequestWatchPoller({
    now: () => Date.now(),
    logic: () => loadGithubChangeRequests(),
    reads: () => changeRequestService(),
    deliver: deliverChangeRequestWatchWake,
  })
  let wake: (() => void) | null = null
  const release = onChangeRequestWatchStarted(() => wake?.())
  yield* Effect.addFinalizer(() => Effect.sync(release))
  const waitForStart = Effect.callback<void>((resume) => {
    wake = () => resume(Effect.void)
    return Effect.sync(() => {
      wake = null
    })
  })
  const loop = Effect.gen(function* () {
    while (true) {
      yield* poller.tick.pipe(
        Effect.provide(context),
        Effect.catchCause((cause) =>
          Effect.sync(() => {
            if (Cause.hasInterruptsOnly(cause)) return
            logger.warn('A change request watch pass failed', { cause: Cause.pretty(cause) })
          }),
        ),
      )
      yield* Effect.raceFirst(waitForStart, Effect.sleep(CHANGE_REQUEST_WATCH_TICK_MS))
    }
  })
  yield* Effect.forkScoped(loop)
})
