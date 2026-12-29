import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { ChangeRequestSummary } from '@shared/types/change-request-hosted'
import type {
  LinkedChangeRequestIdentity,
  LinkedChangeRequestSnapshot,
} from '@shared/types/linked-change-request'
import {
  foldsNameCase,
  linkedChangeRequestIdentityFromUrl,
  linkedChangeRequestKey,
} from '@shared/utils/change-request-url'
import * as Effect from 'effect/Effect'
import { createLogger } from '../logger'
import type { ChangeRequestRead } from '../services/source-control/change-request-service-core'
import type { ChangeRequestNotice } from '../services/source-control/found-change-request-listener'
import {
  type CountsSource,
  checksRollup,
  type LinkedChecks,
  summaryChecks,
  waitsSeenBy,
} from './change-request-snapshot-checks'

/*
 * The Session Host's follower of Linked change requests (#702): what the change-request service
 * reads of a request (a summary, a detail, its checks, a branch lookup, a creation, an action's
 * answer) is written to the snapshot of every link of that request, and a change the service
 * reports is read again for a request known to be linked. A link made after a request was read
 * gets what that read said at once. It has no timer: the reads come from the agent, the windows,
 * the watches (checks every 2 minutes) and `linked-change-request-refresh.ts`, which reads a new
 * link once and a stale one when a window lists it. For a request no Session links it costs at
 * most one indexed UPDATE that matches no row, and that once per request in `SNAPSHOT_RECHECK_MS`
 * while what it reads stays the same.
 */

const logger = createLogger('linked-change-requests')

/** Requests whose last written snapshot is remembered; the least recently read goes first. */
const REMEMBERED_REQUESTS = 512
/** How long an unchanged read is not written again, so `readAt` stays roughly true. */
export const SNAPSHOT_RECHECK_MS = 5 * 60_000

type ChecksRead = Extract<ChangeRequestRead, { readonly kind: 'checks' }>

/** Checks read of a request no summary or detail was remembered for; the next one places them. */
const UNPLACED_CHECKS = 64

interface Remembered {
  /** The snapshot without `readAt`, as last written. */
  readonly content: string
  readonly writtenAt: number
  readonly snapshot: LinkedChangeRequestSnapshot
  /** Whether the last write reached a link. */
  readonly linked: boolean
  /** The request's link key, by which a new link finds what was last read of it. */
  readonly linkKey: string
  /** The request as its links name it, for a read that carries no URL (its checks). */
  readonly identity: LinkedChangeRequestIdentity
  /** The detail or checks read the snapshot's counts came from. */
  readonly counts: CountsSource | null
}

/** Checks read before a summary or detail placed them, with the read they came from. */
interface UnplacedChecks {
  readonly checks: LinkedChecks
  readonly counts: CountsSource
}

/** A read that carries the request's URL: a summary or a detail. */
type PlacedChangeRequestRead = Exclude<ChangeRequestRead, { readonly kind: 'checks' }>

function updatedAtOf(value: ChangeRequestSummary, previous: number | null) {
  const parsed = value.updatedAt === null ? Number.NaN : Date.parse(value.updatedAt)
  return Number.isFinite(parsed) ? parsed : previous
}

/**
 * The snapshot a read gives, over what was last written for the request: a field the read does not
 * know (a summary's check counts, a CLI driver's review decision) keeps its earlier value.
 */
export function snapshotFromRead(
  read: PlacedChangeRequestRead,
  previous: LinkedChangeRequestSnapshot | null,
  now: number,
  /** The counts last read, from the previous snapshot or a checks read not yet placed. */
  previousChecks: LinkedChecks | null,
  /** The read those counts came from. */
  counts: CountsSource | null = null,
) {
  const { value } = read
  const snapshot: LinkedChangeRequestSnapshot = {
    title: value.title,
    state: value.state,
    headRef: value.headRef,
    baseRef: value.baseRef,
    checks:
      read.kind === 'detail'
        ? checksRollup(read.value.checks)
        : summaryChecks(
            read.value,
            previousChecks,
            waitsSeenBy(counts, read.value.headCommit, now, SNAPSHOT_RECHECK_MS),
          ),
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
  return foldsNameCase(repository.provider) ? id.toLowerCase() : id
}

function contentOf(snapshot: LinkedChangeRequestSnapshot) {
  const { readAt: _readAt, ...content } = snapshot
  return JSON.stringify(content)
}

/** The counts last read of a request, and the read they came from. */
function lastCounts(last: Remembered | undefined, unplaced: UnplacedChecks | undefined) {
  if (last !== undefined) return { checks: last.snapshot.checks ?? null, counts: last.counts }
  return { checks: unplaced?.checks ?? null, counts: unplaced?.counts ?? null }
}

/** A detail lists every check, so its counts are read now; a summary's stand on earlier ones. */
function countsAfter(read: PlacedChangeRequestRead, now: number, before: CountsSource | null) {
  const counts: CountsSource | null =
    read.kind === 'detail' ? { headCommit: read.value.headCommit, readAt: now } : before
  return counts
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
  const unplacedChecks = new Map<string, UnplacedChecks>()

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

  function rememberUnplaced(key: string, checks: UnplacedChecks) {
    unplacedChecks.delete(key)
    unplacedChecks.set(key, checks)
    while (unplacedChecks.size > UNPLACED_CHECKS) {
      const oldest = unplacedChecks.keys().next()
      if (oldest.done) break
      unplacedChecks.delete(oldest.value)
    }
  }

  /** Writes a request's snapshot, unless it says what was written a moment ago. */
  function writeSnapshot(
    key: string,
    identity: LinkedChangeRequestIdentity,
    snapshot: LinkedChangeRequestSnapshot,
    counts: CountsSource | null,
  ) {
    return Effect.gen(function* () {
      const last = remembered.get(key)
      const content = contentOf(snapshot)
      if (last?.content === content && snapshot.readAt - last.writtenAt < SNAPSHOT_RECHECK_MS) {
        remember(key, { ...last, counts })
        return
      }
      const changed = yield* deps.write(identity, snapshot)
      remember(key, {
        content,
        writtenAt: snapshot.readAt,
        snapshot,
        linked: changed.length > 0,
        linkKey: linkedChangeRequestKey(identity),
        identity,
        counts,
      })
    })
  }

  /** A summary or a detail: the request's own URL names its links. */
  function followPlacedRead(read: PlacedChangeRequestRead) {
    return Effect.gen(function* () {
      const identity = linkedChangeRequestIdentityFromUrl(read.value.url)
      if (!identity) return
      const key = requestIdOf(read.value.repository, read.value.number)
      const last = remembered.get(key)
      const before = lastCounts(last, unplacedChecks.get(key))
      unplacedChecks.delete(key)
      const now = deps.now()
      yield* writeSnapshot(
        key,
        identity,
        snapshotFromRead(read, last?.snapshot ?? null, now, before.checks, before.counts),
        countsAfter(read, now, before.counts),
      )
    })
  }

  /**
   * The checks on a request's head (a watch reads them every poll, the inspector on its Checks
   * tab): their counts replace the snapshot's. They carry no URL, so a request not remembered
   * keeps them for its next summary or detail.
   */
  function followChecks(read: ChecksRead) {
    return Effect.gen(function* () {
      const key = requestIdOf(read.request.repository, read.request.number)
      const readAt = deps.now()
      const checks = checksRollup(read.value.checks)
      const counts: CountsSource = { headCommit: read.value.headCommit, readAt }
      const last = remembered.get(key)
      if (last === undefined) return rememberUnplaced(key, { checks, counts })
      yield* writeSnapshot(key, last.identity, { ...last.snapshot, checks, readAt }, counts)
    })
  }

  function followRead(read: ChangeRequestRead) {
    return read.kind === 'checks' ? followChecks(read) : followPlacedRead(read)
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
