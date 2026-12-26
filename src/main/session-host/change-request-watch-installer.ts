import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import { redactSourceControlText } from '../adapters/pi/source-control-tool-redaction'
import { loadGithubChangeRequests } from '../adapters/source-control/github-change-requests/github-change-requests-module'
import { SessionId } from '@shared/types/brand'
import {
  installWatchChecksReader,
  listSessionChangeRequestWatches,
  onChangeRequestWatchStarted,
  startChangeRequestWatch,
  stopChangeRequestWatch,
} from '../application/change-request-watch'
import { createLogger } from '../logger'
import { changeRequestService } from '../services/source-control/change-request-service-runtime'
import { installAgentChangeRequestWatches } from '../services/source-control/found-change-request-listener'
import { deliverChangeRequestWatchWake } from './change-request-watch-delivery'
import {
  CHANGE_REQUEST_WATCH_TICK_MS,
  createChangeRequestWatchPoller,
} from './change-request-watch-poller'
import { watchChecksFinished } from './change-request-watch-checks-finished'
import { createChangeRequestWatchStartSignal } from './change-request-watch-start-signal'

const logger = createLogger('change-request-watch')

type PollerDependencies =
  | Effect.Services<ReturnType<typeof deliverChangeRequestWatchWake>>
  | Effect.Services<ReturnType<typeof createChangeRequestWatchPoller<never>>['tick']>
  | Effect.Services<ReturnType<typeof startChangeRequestWatch>>

/**
 * Runs the Change request watch poller in the Session Host (`change-request-watch-poller.ts`):
 * a tick every `CHANGE_REQUEST_WATCH_TICK_MS`, and one as soon as a watch starts, so its first
 * read does not wait. A tick that fails is logged; the next one tries again. It also serves the
 * watches the agent's `pull_request_watch` tool starts, stops and lists.
 */
export const runChangeRequestWatchesBackground = Effect.gen(function* () {
  const context = yield* Effect.context<PollerDependencies>()
  const poller = createChangeRequestWatchPoller({
    now: () => Date.now(),
    logic: () => loadGithubChangeRequests(),
    reads: () => ({ ...changeRequestService(), redact: redactSourceControlText }),
    holdLiveEvents: (target, ms) => changeRequestService().holdLiveEvents(target, ms),
    deliver: deliverChangeRequestWatchWake,
  })
  const run = Effect.runPromiseWith(context)
  const releaseAgent = installAgentChangeRequestWatches({
    start: (sessionId, url, until) =>
      run(
        startChangeRequestWatch(SessionId(sessionId), { url }, { until, startedBy: 'agent-tool' }),
      ),
    stop: (sessionId, url) => run(stopChangeRequestWatch(SessionId(sessionId), { url })),
    list: (sessionId) => run(listSessionChangeRequestWatches(SessionId(sessionId))),
  })
  yield* Effect.addFinalizer(() => Effect.sync(releaseAgent))
  const releaseChecks = installWatchChecksReader((identity) =>
    watchChecksFinished(changeRequestService())(identity),
  )
  yield* Effect.addFinalizer(() => Effect.sync(releaseChecks))
  const started = createChangeRequestWatchStartSignal()
  const release = onChangeRequestWatchStarted(started.notify)
  yield* Effect.addFinalizer(() => Effect.sync(release))
  // A host's live event about a watched request reads it in a pass that starts at once.
  const releaseEvents = changeRequestService().onAnyChange((change) => {
    if (change.reason !== 'host-event') return
    poller.readNow(change)
    started.notify()
  })
  yield* Effect.addFinalizer(() => Effect.sync(releaseEvents))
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
      yield* Effect.raceFirst(started.wait, Effect.sleep(CHANGE_REQUEST_WATCH_TICK_MS))
    }
  })
  yield* Effect.forkScoped(loop)
})
