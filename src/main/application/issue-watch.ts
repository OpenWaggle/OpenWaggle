import type { SessionId } from '@shared/types/brand'
import { LINKED_CHANGE_REQUEST_PROVIDERS } from '@shared/schemas/linked-change-request'
import type {
  ChangeRequestWatchStarter,
  ChangeRequestWatchUntil,
} from '@shared/types/change-request-watch'
import type { LinkedChangeRequestTarget } from '@shared/types/linked-change-request'
import type {
  IssueWatchRefusal,
  LinkedIssueTarget,
  StartIssueWatchResult,
  StopIssueWatchResult,
} from '@shared/types/linked-issue'
import { linkedIssueIdentityOf, linkedIssueKey, parseIssueUrl } from '@shared/utils/issue-url'
import * as Effect from 'effect/Effect'
import { ChangeRequestWatchRepository } from '../ports/change-request-watch-repository'
import { publishSessionHostEvent } from '../session-host/session-host-events'
import {
  announceWatchStarted,
  startChangeRequestWatch,
  stopChangeRequestWatch,
} from './change-request-watch'
import { linkIssue, settingsIssueHostTest } from './linked-issues'

/*
 * Issue watches (glossary: Change request watch, extended to issues by #702): the Host follows one
 * Linked issue for one Session and delivers a Host-written message into it when the issue gets a
 * comment, closes or reopens, or its labels or assignees change. These start and stop them; the
 * Session Host's poller (`session-host/change-request-watch-poller.ts`) does the following, with
 * the same delivery, idempotency and settle rules as a request's watch. A watch writes nothing to
 * the host, so starting one asks nobody.
 */

function refused(reason: IssueWatchRefusal, message: string) {
  const result: StartIssueWatchResult = { status: 'refused', reason, message }
  return result
}

/** An issue watches read through GitHub, GitLab or TanStack Source's issue tracker. */
function isWatchableTracker(tracker: string | null) {
  return LINKED_CHANGE_REQUEST_PROVIDERS.some((provider) => provider === tracker)
}

/** A watch change reaches windows as a change of the Session's linked issues, which carry it. */
function publishWatchChanged(sessionId: SessionId) {
  publishSessionHostEvent({ kind: 'session-issues-changed', sessionId })
}

/**
 * Starts a watch of an issue for a Session. An issue the Session has not linked is linked first,
 * as a link by whoever asked. Starting it again changes nothing and never makes a second watch.
 * An issue already closed is watched too: a reopen or a comment is news.
 */
export function startIssueWatch(
  sessionId: SessionId,
  target: LinkedIssueTarget,
  startedBy: ChangeRequestWatchStarter,
) {
  return Effect.gen(function* () {
    const linked = yield* linkIssue(sessionId, target, startedBy)
    if (linked.status === 'refused') return refused(linked.reason, linked.message)
    if (linked.status === 'dismissed') {
      return refused('not-watchable', 'This issue was unlinked from the session.')
    }
    const { link } = linked
    const { identity } = link
    if (
      !isWatchableTracker(identity.tracker) ||
      identity.host === null ||
      identity.owner === null ||
      identity.repository === null ||
      identity.number === null
    ) {
      return refused(
        'not-watchable',
        'OpenWaggle can watch issues on GitHub, GitLab and TanStack Source only.',
      )
    }
    const repository = yield* ChangeRequestWatchRepository
    const outcome = yield* repository.upsertIssue({
      sessionId,
      key: link.key,
      startedBy,
      now: Date.now(),
    })
    if (outcome === null) return refused('session-not-found', 'This session no longer exists.')
    if (outcome.status === 'started') {
      publishWatchChanged(sessionId)
      announceWatchStarted()
    }
    const result: StartIssueWatchResult = {
      status: outcome.status,
      link: { ...link, watch: outcome.watch },
      watch: outcome.watch,
    }
    return result
  })
}

/** Stops a Session's watch of an issue; the link stays. */
export function stopIssueWatch(sessionId: SessionId, target: LinkedIssueTarget) {
  return Effect.gen(function* () {
    const hostTest = yield* settingsIssueHostTest()
    const identity = linkedIssueIdentityOf(target, hostTest)
    if (!identity) return { status: 'not-watched' } satisfies StopIssueWatchResult
    const repository = yield* ChangeRequestWatchRepository
    const removed = yield* repository.remove({
      sessionId,
      key: linkedIssueKey(identity),
      kind: 'issue',
    })
    if (!removed) return { status: 'not-watched' } satisfies StopIssueWatchResult
    publishWatchChanged(sessionId)
    return { status: 'stopped' } satisfies StopIssueWatchResult
  })
}

/**
 * Whether a watch's address names an issue, not a request: `change-request-watch:start` and
 * `:stop` serve both, and the two address shapes never overlap (`/issues/7`, `/-/issues/7`,
 * `/@owner/repo/issues/7` against `/pull/7` and `/-/merge_requests/7`).
 */
function isIssueWatchAddress(url: string) {
  return settingsIssueHostTest().pipe(
    Effect.map((hostTest) => parseIssueUrl(url, hostTest) !== null),
  )
}

/** The person's start of a watch by address: an issue's watch for an issue's address. */
export function startWatchAt(
  sessionId: SessionId,
  target: LinkedChangeRequestTarget,
  until: ChangeRequestWatchUntil,
) {
  return Effect.gen(function* () {
    if (yield* isIssueWatchAddress(target.url)) {
      return yield* startIssueWatch(sessionId, target, 'person')
    }
    return yield* startChangeRequestWatch(sessionId, target, { until, startedBy: 'person' })
  })
}

/** The person's stop of a watch by address. */
export function stopWatchAt(sessionId: SessionId, target: LinkedChangeRequestTarget) {
  return Effect.gen(function* () {
    if (yield* isIssueWatchAddress(target.url)) return yield* stopIssueWatch(sessionId, target)
    return yield* stopChangeRequestWatch(sessionId, target)
  })
}
