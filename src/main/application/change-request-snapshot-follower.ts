import type {
  ChangeRequestCheckStatus,
  SourceControlRepositoryIdentity,
} from '@shared/types/change-request'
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
}

type LinkedChecks = NonNullable<LinkedChangeRequestSnapshot['checks']>
type CheckList = readonly {
  readonly name: string
  readonly status: ChangeRequestCheckStatus
  readonly waitingOn?: unknown
}[]
/** A read that carries the request's URL: a summary or a detail. */
type PlacedChangeRequestRead = Exclude<ChangeRequestRead, { readonly kind: 'checks' }>

/**
 * The counts a link shows of a request's checks; a cancelled check counts as failed. A pending
 * check that waits on a person (a workflow approval, an environment review) also counts as waiting.
 */
function checksRollup(list: CheckList) {
  const checks: LinkedChecks = { passed: 0, failed: 0, pending: 0, failedNames: [] }
  const failedNames: string[] = []
  let { passed, failed, pending } = checks
  let waiting = 0
  for (const check of list) {
    if (check.status === 'passed') passed += 1
    if (check.status === 'pending') pending += 1
    if (check.status === 'pending' && check.waitingOn !== undefined) waiting += 1
    if (check.status === 'failed' || check.status === 'cancelled') {
      failed += 1
      failedNames.push(check.name)
    }
  }
  return {
    passed,
    failed,
    pending,
    ...(waiting > 0 ? { waiting } : {}),
    failedNames,
  } satisfies LinkedChecks
}

/**
 * A summary cannot see a run that waits for approval: it has no check run, so the rollup says
 * passing, or none when it is the head's only run. The counts of the last detail still hold.
 */
function waitsUnseen(state: ChangeRequestSummary['checksState'], previous: LinkedChecks | null) {
  if (previous === null || (previous.waiting ?? 0) === 0 || previous.failed > 0) return false
  return state === 'passing' || state === 'none'
}

/** Counts a summary's checks state still agrees with, or null when they are stale or unknown. */
function summaryChecks(summary: ChangeRequestSummary, previous: LinkedChecks | null) {
  const state = summary.checksState
  const none: LinkedChecks = { passed: 0, failed: 0, pending: 0, failedNames: [] }
  if (waitsUnseen(state, previous)) return previous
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
  read: PlacedChangeRequestRead,
  previous: LinkedChangeRequestSnapshot | null,
  now: number,
  /** The counts last read, from the previous snapshot or a checks read not yet placed. */
  previousChecks: LinkedChecks | null,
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
        : summaryChecks(read.value, previousChecks),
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
  const unplacedChecks = new Map<string, LinkedChecks>()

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

  function rememberUnplaced(key: string, checks: LinkedChecks) {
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
  ) {
    return Effect.gen(function* () {
      const last = remembered.get(key)
      const content = contentOf(snapshot)
      if (last?.content === content && snapshot.readAt - last.writtenAt < SNAPSHOT_RECHECK_MS) {
        remember(key, last)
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
      const previousChecks = last?.snapshot.checks ?? unplacedChecks.get(key) ?? null
      unplacedChecks.delete(key)
      yield* writeSnapshot(
        key,
        identity,
        snapshotFromRead(read, last?.snapshot ?? null, deps.now(), previousChecks),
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
      const checks = checksRollup(read.value.checks)
      const last = remembered.get(key)
      if (last === undefined) {
        rememberUnplaced(key, checks)
        return
      }
      yield* writeSnapshot(key, last.identity, { ...last.snapshot, checks, readAt: deps.now() })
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
