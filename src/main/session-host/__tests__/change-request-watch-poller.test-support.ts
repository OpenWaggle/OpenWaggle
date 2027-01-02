/**
 * A Change request watch poller over the test database, a fake host and a clock the test moves,
 * for the poller's tests.
 */
import { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import {
  insertRun,
  runLinks,
} from '../../application/__tests__/linked-change-requests.test-support'
import { startIssueWatch, stopIssueWatch } from '../../application/issue-watch'
import {
  listSessionChangeRequestWatches,
  startChangeRequestWatch,
} from '../../application/change-request-watch'
import {
  type FakeRequest,
  fakeReads,
  REQUEST_URL,
} from '../../domain/change-request-watch/__tests__/watch-test-support'
import {
  type FakeIssue,
  fakeIssue,
  fakeIssueReads,
  ISSUE_URL,
} from '../../domain/change-request-watch/__tests__/issue-watch-test-support'
import { prepareIssueWatchWake } from '../../domain/change-request-watch/issue-watch-message'
import { readWatchedIssue } from '../../domain/change-request-watch/issue-watch-observation'
import { advanceIssueWatch } from '../../domain/change-request-watch/issue-watch-progress'
import { prepareWatchWake } from '../../domain/change-request-watch/watch-message'
import { readWatchedChangeRequest } from '../../domain/change-request-watch/watch-observation'
import { advanceWatch, WATCH_POLL_MS } from '../../domain/change-request-watch/watch-progress'
import { ChangeRequestWatchRepository } from '../../ports/change-request-watch-repository'
import {
  type ChangeRequestWatchDelivery,
  type ChangeRequestWatchWake,
  createChangeRequestWatchPoller,
} from '../change-request-watch-poller'

const LOGIC = {
  readWatchedChangeRequest,
  advanceWatch,
  prepareWatchWake,
  readWatchedIssue,
  advanceIssueWatch,
  prepareIssueWatchWake,
}

export const DESKTOP_CALLER = 'gui:local-user'

/**
 * How the fake Host answers a wake: as Session Control would, or by committing the Run as the
 * desktop user and then failing, as a delivery does when publishing its response throws.
 */
type FakeDelivery = ChangeRequestWatchDelivery | 'commits-then-fails'

/** A poller over the test database, a fake host and a clock the test moves. */
export function pollerHarness(request: FakeRequest, issue: FakeIssue = fakeIssue()) {
  let offset = 0
  /** Each live-events hold a pass asked for: the request's key and how long. */
  const holds: { readonly key: string; readonly ms: number }[] = []
  let answer: FakeDelivery = 'started'
  const wakes: ChangeRequestWatchWake[] = []
  const { reads, calls } = fakeReads(request)
  const issueReads = fakeIssueReads(issue)
  let loads = 0
  const make = () =>
    createChangeRequestWatchPoller({
      now: () => Date.now() + offset,
      logic: async () => {
        loads += 1
        return LOGIC
      },
      reads: () => reads,
      issueReads: () => issueReads.reads,
      holdLiveEvents: (target, ms) => {
        const { repository } = target
        holds.push({ key: `${repository.owner}/${repository.repository}#${target.number}`, ms })
      },
      deliver: (wake) =>
        Effect.gen(function* () {
          if (answer !== 'commits-then-fails') {
            if (answer === 'started') wakes.push(wake)
            return answer
          }
          const repository = yield* ChangeRequestWatchRepository
          const { idempotencyKey } = wake
          yield* repository.recordWakeCaller({ idempotencyKey, callerId: DESKTOP_CALLER })
          yield* insertRun(wake.sessionId, 'run-committed', idempotencyKey, DESKTOP_CALLER)
          return yield* Effect.fail(new Error('Publishing the response failed.'))
        }),
    })
  let poller = make()
  return {
    tick: () => runLinks(poller.tick),
    /** The next poll is due. */
    advance: () => {
      offset += WATCH_POLL_MS
    },
    answer: (next: FakeDelivery) => {
      answer = next
    },
    /** A new Host process over the same database. */
    restart: () => {
      poller = make()
    },
    /** The host said a request changed, as the installer passes the service's event on. */
    readNow: (change: Parameters<ReturnType<typeof make>['readNow']>[0]) => poller.readNow(change),
    holds,
    wakes,
    calls,
    /** What the poller asked of the fake issue tracker. */
    issueCalls: issueReads.calls,
    loads: () => loads,
  }
}

export const watchClosed = (session: string) =>
  runLinks(
    startChangeRequestWatch(
      SessionId(session),
      { url: REQUEST_URL },
      { until: 'closed', startedBy: 'agent-tool' },
    ),
  )

export const summaries = (session: string) =>
  runLinks(listSessionChangeRequestWatches(SessionId(session)))

export const watchIssue = (session: string) =>
  runLinks(startIssueWatch(SessionId(session), { url: ISSUE_URL }, 'agent-tool'))

export const unwatchIssue = (session: string) =>
  runLinks(stopIssueWatch(SessionId(session), { url: ISSUE_URL }))
