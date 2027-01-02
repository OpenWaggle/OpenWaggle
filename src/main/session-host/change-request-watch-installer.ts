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
import { listSessionLinkedIssues } from '../application/linked-issues'
import { startIssueWatch, stopIssueWatch } from '../application/issue-watch'
import { createLogger } from '../logger'
import { changeRequestService } from '../services/source-control/change-request-service-runtime'
import { installAgentChangeRequestWatches } from '../services/source-control/found-change-request-listener'
import { installAgentIssueWatches } from '../services/source-control/found-issue-listener'
import { issueTrackerService } from '../services/source-control/issue-tracker-service-runtime'
import { deliverChangeRequestWatchWake } from './change-request-watch-delivery'
import {
  CHANGE_REQUEST_WATCH_TICK_MS,
  createChangeRequestWatchPoller,
} from './change-request-watch-poller'
import { watchChecksFinished } from './change-request-watch-live-events'
import { createChangeRequestWatchStartSignal } from './change-request-watch-start-signal'

const logger = createLogger('change-request-watch')

type PollerDependencies =
  | Effect.Services<ReturnType<typeof deliverChangeRequestWatchWake>>
  | Effect.Services<ReturnType<typeof createChangeRequestWatchPoller<never>>['tick']>
  | Effect.Services<ReturnType<typeof startChangeRequestWatch>>
  | Effect.Services<ReturnType<typeof startIssueWatch>>
  | Effect.Services<ReturnType<typeof listSessionLinkedIssues>>

/**
 * Runs the Change request watch poller in the Session Host (`change-request-watch-poller.ts`):
 * a tick every `CHANGE_REQUEST_WATCH_TICK_MS`, and one as soon as a watch starts, so its first
 * read does not wait. A tick that fails is logged; the next one tries again. It also serves the
 * watches the agent's `pull_request_watch` and `issue_watch` tools start, stop and list.
 */
export const runChangeRequestWatchesBackground = Effect.gen(function* () {
  const context = yield* Effect.context<PollerDependencies>()
  const poller = createChangeRequestWatchPoller({
    now: () => Date.now(),
    logic: () => loadGithubChangeRequests(),
    reads: () => ({ ...changeRequestService(), redact: redactSourceControlText }),
    issueReads: () => ({
      detail: (target) => issueTrackerService().use((service) => service.detail(target)),
      comments: (target, cursor) =>
        issueTrackerService().use((service) => service.comments(target, cursor)),
      viewer: (target) => changeRequestService().viewer(target),
      redact: redactSourceControlText,
    }),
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
  const releaseIssues = installAgentIssueWatches({
    start: (sessionId, url) => run(startIssueWatch(SessionId(sessionId), { url }, 'agent-tool')),
    stop: (sessionId, url) => run(stopIssueWatch(SessionId(sessionId), { url })),
    list: (sessionId) =>
      run(listSessionLinkedIssues(SessionId(sessionId))).then((links) =>
        links.filter((link) => link.watch !== null),
      ),
  })
  yield* Effect.addFinalizer(() => Effect.sync(releaseIssues))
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
