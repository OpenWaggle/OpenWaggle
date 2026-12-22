import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { ChangeRequestDetail, ChangeRequestSummary } from '@shared/types/change-request-hosted'
import type {
  LinkedChangeRequestIdentity,
  LinkedChangeRequestSnapshot,
} from '@shared/types/linked-change-request'
import {
  linkedChangeRequestIdentityFromUrl,
  linkedChangeRequestKey,
} from '@shared/utils/change-request-url'
import * as Effect from 'effect/Effect'
import { createLogger } from '../logger'
import type { LinkedChangeRequestRepository } from '../ports/linked-change-request-repository'
import type { ChangeRequestRead } from '../services/source-control/change-request-service-core'
import {
  type ChangeRequestNotice,
  installChangeRequestNoticeListener,
} from '../services/source-control/found-change-request-listener'
import { onChangeRequestLinked, updateLinkedChangeRequestSnapshot } from './linked-change-requests'

/*
 * The Session Host's follower of Linked change requests (#702): what the change-request service
 * reads of a request (a summary, a detail, a branch lookup, a creation, an action's answer) is
 * written to the snapshot of every link of that request, and a change the service reports is
 * read again for a request known to be linked. A link made after a request was read gets what
 * that read said at once. It never polls: between reads, freshness is the watch's job. For a request no Session links it costs at most one indexed UPDATE that matches no
 * row, and that once per request in `RECHECK_MS` while what it reads stays the same.
 */

const logger = createLogger('linked-change-requests')

/** Requests whose last written snapshot is remembered; the least recently read goes first. */
const REMEMBERED_REQUESTS = 512
/** How long an unchanged read is not written again, so `readAt` stays roughly true. */
export const SNAPSHOT_RECHECK_MS = 5 * 60_000

type Checks = NonNullable<LinkedChangeRequestSnapshot['checks']>

interface Remembered {
  /** The snapshot without `readAt`, as last written. */
  readonly content: string
  readonly writtenAt: number
  readonly snapshot: LinkedChangeRequestSnapshot
  /** Whether the last write reached a link. */
  readonly linked: boolean
  /** The request's link key, by which a new link finds what was last read of it. */
  readonly linkKey: string
}

function detailChecks(detail: ChangeRequestDetail) {
  const checks: Checks = { passed: 0, failed: 0, pending: 0, failedNames: [] }
  const failedNames: string[] = []
  let { passed, failed, pending } = checks
  for (const check of detail.checks) {
    if (check.status === 'passed') passed += 1
    if (check.status === 'pending') pending += 1
    if (check.status === 'failed' || check.status === 'cancelled') {
      failed += 1
      failedNames.push(check.name)
    }
  }
  return { passed, failed, pending, failedNames } satisfies Checks
}

/** Counts a summary's checks state still agrees with, or null when they are stale or unknown. */
function summaryChecks(summary: ChangeRequestSummary, previous: Checks | null) {
  const state = summary.checksState
  const none: Checks = { passed: 0, failed: 0, pending: 0, failedNames: [] }
  if (state === 'none') return none
  if (state === 'unknown' || previous === null) return previous
  const agrees =
    (state === 'passing' && previous.failed === 0 && previous.pending === 0) ||
    (state === 'failing' && previous.failed > 0) ||
    (state === 'pending' && previous.pending > 0 && previous.failed === 0)
  return agrees ? previous : null
}

function updatedAtOf(value: ChangeRequestSummary, previous: number | null) {
  const parsed = value.updatedAt === null ? Number.NaN : Date.parse(value.updatedAt)
  return Number.isFinite(parsed) ? parsed : previous
}

/**
 * The snapshot a read gives, over what was last written for the request: a field the read does not
 * know (a summary's check counts, a CLI driver's review decision) keeps its earlier value.
 */
export function snapshotFromRead(
  read: ChangeRequestRead,
  previous: LinkedChangeRequestSnapshot | null,
  now: number,
) {
  const { value } = read
  const snapshot: LinkedChangeRequestSnapshot = {
    title: value.title,
    state: value.state,
    headRef: value.headRef,
    baseRef: value.baseRef,
    checks:
      read.kind === 'detail'
        ? detailChecks(read.value)
        : summaryChecks(read.value, previous?.checks ?? null),
    reviewDecision:
      value.reviewDecision === 'unknown'
        ? (previous?.reviewDecision ?? null)
        : value.reviewDecision,
    unresolvedCommentCount:
      read.kind === 'detail'
        ? (read.value.unresolvedReviewThreadsCount ?? previous?.unresolvedCommentCount ?? null)
        : (previous?.unresolvedCommentCount ?? null),
    updatedAt: updatedAtOf(value, previous?.updatedAt ?? null),
    readAt: now,
  }
  return snapshot
}

/**
 * One request as the service names it, by repository and number. A change the service reports
 * carries no URL, so the follower remembers requests by this, not by the link key.
 */
function requestIdOf(repository: SourceControlRepositoryIdentity, number: number) {
  const id = `${repository.provider}:${repository.host}/${repository.owner}/${repository.repository}#${number}`
  return repository.provider === 'github' ? id.toLowerCase() : id
}

function contentOf(snapshot: LinkedChangeRequestSnapshot) {
  const { readAt: _readAt, ...content } = snapshot
  return JSON.stringify(content)
}

export interface ChangeRequestSnapshotFollowerDeps<E, R> {
  readonly write: (
    identity: LinkedChangeRequestIdentity,
    snapshot: LinkedChangeRequestSnapshot,
  ) => Effect.Effect<readonly unknown[], E, R>
  readonly now: () => number
}

function warnOfFailure(cause: unknown) {
  return Effect.sync(() =>
    logger.warn('Could not update a linked change request snapshot', { cause: String(cause) }),
  )
}

/** The follower's decisions, over an injected write; `follow` and `followLink` never fail. */
export function createChangeRequestSnapshotFollower<E, R>(
  deps: ChangeRequestSnapshotFollowerDeps<E, R>,
) {
  const remembered = new Map<string, Remembered>()
  /** Link key to the request id it is remembered under. */
  const byLinkKey = new Map<string, string>()

  function remember(key: string, entry: Remembered) {
    remembered.delete(key)
    remembered.set(key, entry)
    byLinkKey.set(entry.linkKey, key)
    while (remembered.size > REMEMBERED_REQUESTS) {
      const oldest = remembered.entries().next()
      if (oldest.done) break
      remembered.delete(oldest.value[0])
      byLinkKey.delete(oldest.value[1].linkKey)
    }
  }

  /** Writes what one read says, unless it says what was written a moment ago. */
  function followRead(read: ChangeRequestRead) {
    return Effect.gen(function* () {
      const identity = linkedChangeRequestIdentityFromUrl(read.value.url)
      if (!identity) return
      const key = requestIdOf(read.value.repository, read.value.number)
      const last = remembered.get(key)
      const now = deps.now()
      const snapshot = snapshotFromRead(read, last?.snapshot ?? null, now)
      const content = contentOf(snapshot)
      if (last?.content === content && now - last.writtenAt < SNAPSHOT_RECHECK_MS) {
        remember(key, last)
        return
      }
      const changed = yield* deps.write(identity, snapshot)
      remember(key, {
        content,
        writtenAt: now,
        snapshot,
        linked: changed.length > 0,
        linkKey: linkedChangeRequestKey(identity),
      })
    })
  }

  /**
   * A Session linked a request: the link gets what was last read of it, which no later read would
   * write while it says the same (a request is created and read before its composer link exists).
   */
  function followLink(identity: LinkedChangeRequestIdentity) {
    return Effect.gen(function* () {
      const key = byLinkKey.get(linkedChangeRequestKey(identity))
      const last = key === undefined ? undefined : remembered.get(key)
      if (key === undefined || last === undefined) return
      yield* deps.write(identity, last.snapshot)
      remember(key, { ...last, linked: true })
    }).pipe(Effect.catchCause(warnOfFailure))
  }

  /** A change the service reported: read the request again when a Session links it. */
  function followChange(notice: Extract<ChangeRequestNotice, { kind: 'changed' }>) {
    return Effect.gen(function* () {
      const { change } = notice
      const key = requestIdOf(change.repository, change.number)
      // Only a request whose last write reached a link is read again: no lookup, no request.
      if (remembered.get(key)?.linked !== true) return
      // A successful read reaches the follower as a read of its own; a failure changes nothing.
      yield* Effect.promise(notice.readSummary)
    })
  }

  function follow(notice: ChangeRequestNotice) {
    const effect = notice.kind === 'read' ? followRead(notice.read) : followChange(notice)
    return effect.pipe(Effect.catchCause(warnOfFailure))
  }

  return { follow, followLink }
}

/** Installs the follower before the Host serves clients; it stops with the Host's scope. */
export const installChangeRequestSnapshotFollower = Effect.gen(function* () {
  const runFork = Effect.runForkWith(yield* Effect.context<LinkedChangeRequestRepository>())
  const follower = createChangeRequestSnapshotFollower({
    write: updateLinkedChangeRequestSnapshot,
    now: () => Date.now(),
  })
  // The SQLite update runs after the read that reported it has answered, never inside it.
  const release = installChangeRequestNoticeListener((notice) => {
    setImmediate(() => runFork(follower.follow(notice)))
  })
  const releaseLinked = onChangeRequestLinked((identity) => {
    setImmediate(() => runFork(follower.followLink(identity)))
  })
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      release()
      releaseLinked()
    }),
  )
})
