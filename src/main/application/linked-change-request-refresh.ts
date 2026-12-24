import { SOURCE_CONTROL_PROVIDER_IDS } from '@shared/types/change-request'
import type {
  ChangeRequestFailureCode,
  ChangeRequestOutcome,
  ChangeRequestTarget,
} from '@shared/types/change-request-driver'
import type {
  LinkedChangeRequest,
  LinkedChangeRequestIdentity,
} from '@shared/types/linked-change-request'
import { sourceControlHostKey } from '@shared/types/source-control'
import { linkedChangeRequestKey } from '@shared/utils/change-request-url'
import * as Effect from 'effect/Effect'
import { createLogger } from '../logger'
import type { LinkedChangeRequestRepository } from '../ports/linked-change-request-repository'
import { changeRequestService } from '../services/source-control/change-request-service-runtime'
import { installChangeRequestNoticeListener } from '../services/source-control/found-change-request-listener'
import {
  createChangeRequestSnapshotFollower,
  SNAPSHOT_RECHECK_MS,
} from './change-request-snapshot-follower'
import { onChangeRequestLinked, updateLinkedChangeRequestSnapshot } from './linked-change-requests'

/*
 * Reads of Linked change requests that nothing else reads (#702), so a link the person or the
 * agent made shows its title, state and checks without a watch. There is no timer: a new link is
 * read once, and a window's list of one Session's links reads again, after it answers, each link
 * never read or read more than `SNAPSHOT_RECHECK_MS` ago while open or draft. Merged and closed
 * requests are not read again. Each read is a detail through the change-request service, so its
 * cache and the host's rate limit apply, and the snapshot follower writes what it answers.
 *
 * The window does not loop: a read that writes the snapshot tells the window, whose list read
 * then finds the snapshot fresh and asks for nothing; a read that writes nothing tells no one.
 */

const logger = createLogger('linked-change-requests')

/** How long a live request's snapshot counts as fresh: what the follower leaves unwritten. */
export const LINK_REFRESH_STALE_MS = SNAPSHOT_RECHECK_MS
/** Reads in flight at once; the rest wait in a queue. */
export const MAX_CONCURRENT_LINK_REFRESHES = 2
/** The most reads waiting: one Session's links. */
const MAX_QUEUED_LINK_REFRESHES = 50
/** The sidebar's many-Session read asks for at most this many links never read, per call. */
export const MAX_UNREAD_REFRESHES_PER_SUMMARIES = 4
/** One request is not read again by this module sooner, whatever its last read answered. */
export const LINK_REFRESH_SPACING_MS = 60_000
/** A host that answered it has no driver or no credential is left alone this long. */
export const LINK_REFRESH_HOST_REST_MS = 5 * 60_000
const REMEMBERED_ATTEMPTS = 512

/** Failures that will answer the same until the person changes something. */
const HOST_REST_CODES: ReadonlySet<ChangeRequestFailureCode> = new Set([
  'unsupported',
  'not-authenticated',
  'cli-missing',
])

/** Whether a provider's driver reads a request with no checkout; null while that is not known. */
export type ReadsWithoutCheckout = (provider: string) => boolean | null

/**
 * The request a link names on a host OpenWaggle has a driver for, or null for a plain link and for
 * a provider whose driver reads only in a checkout (glab), which a background read has none of.
 * A driver not loaded yet is asked: its first read loads it.
 */
export function linkReadTarget(
  identity: LinkedChangeRequestIdentity,
  readsWithoutCheckout: ReadsWithoutCheckout = () => null,
) {
  const provider = SOURCE_CONTROL_PROVIDER_IDS.find((id) => id === identity.provider)
  const { host, owner, repository, number } = identity
  if (provider === undefined || host === null || owner === null || repository === null) return null
  if (number === null || readsWithoutCheckout(provider) === false) return null
  const target: ChangeRequestTarget = { repository: { provider, host, owner, repository }, number }
  return target
}

/** A link never read, or a live one read longer ago than the follower keeps a read. */
export function linkNeedsRead(link: LinkedChangeRequest, now: number) {
  const { snapshot } = link
  if (snapshot === null) return true
  if (snapshot.state === 'merged' || snapshot.state === 'closed') return false
  return now - snapshot.readAt >= LINK_REFRESH_STALE_MS
}

export interface LinkedChangeRequestRefresherDeps {
  readonly read: (target: ChangeRequestTarget) => Promise<ChangeRequestOutcome<unknown>>
  readonly now: () => number
  readonly readsWithoutCheckout?: ReadsWithoutCheckout
}

interface QueuedRead {
  readonly key: string
  readonly hostKey: string
  readonly target: ChangeRequestTarget
}

/** The refresh decisions over an injected read; nothing it does throws or fails a caller. */
export function createLinkedChangeRequestRefresher(deps: LinkedChangeRequestRefresherDeps) {
  /** Requests queued or in flight. */
  const pending = new Set<string>()
  const queue: QueuedRead[] = []
  const attempts = new Map<string, number>()
  const restingHosts = new Map<string, number>()
  const settled = new Set<() => void>()
  let running = 0

  function rememberAttempt(key: string, at: number) {
    attempts.delete(key)
    attempts.set(key, at)
    while (attempts.size > REMEMBERED_ATTEMPTS) {
      const oldest = attempts.keys().next()
      if (oldest.done) break
      attempts.delete(oldest.value)
    }
  }

  function noteOutcome(hostKey: string, outcome: ChangeRequestOutcome<unknown>) {
    if (outcome.ok) return
    if (outcome.code === 'rate-limited') {
      restingHosts.set(hostKey, outcome.retryAt ?? deps.now() + LINK_REFRESH_HOST_REST_MS)
      return
    }
    if (HOST_REST_CODES.has(outcome.code)) {
      restingHosts.set(hostKey, deps.now() + LINK_REFRESH_HOST_REST_MS)
    }
  }

  function pump() {
    while (running < MAX_CONCURRENT_LINK_REFRESHES) {
      const next = queue.shift()
      if (next === undefined) break
      running += 1
      rememberAttempt(next.key, deps.now())
      void Promise.resolve()
        .then(() => deps.read(next.target))
        .then(
          (outcome) => noteOutcome(next.hostKey, outcome),
          (error: unknown) => logger.warn('Could not read a linked change request', { error }),
        )
        .finally(() => {
          running -= 1
          pending.delete(next.key)
          pump()
        })
    }
    if (running === 0 && queue.length === 0) {
      for (const resolve of [...settled]) resolve()
      settled.clear()
    }
  }

  /** Reads one linked request in the background; false when it is not read now. */
  function request(identity: LinkedChangeRequestIdentity) {
    const target = linkReadTarget(identity, deps.readsWithoutCheckout)
    if (target === null) return false
    const key = linkedChangeRequestKey(identity)
    const now = deps.now()
    const lastAttempt = attempts.get(key)
    if (
      pending.has(key) ||
      (lastAttempt !== undefined && now - lastAttempt < LINK_REFRESH_SPACING_MS)
    ) {
      return false
    }
    const hostKey = `${target.repository.provider}:${sourceControlHostKey(target.repository.host)}`
    if ((restingHosts.get(hostKey) ?? 0) > now || queue.length >= MAX_QUEUED_LINK_REFRESHES) {
      return false
    }
    pending.add(key)
    queue.push({ key, hostKey, target })
    pump()
    return true
  }

  return {
    request,
    /** A window listed one Session's links: read each one never read or gone stale. */
    refreshListed: (links: readonly LinkedChangeRequest[]) => {
      const now = deps.now()
      for (const link of links) if (linkNeedsRead(link, now)) request(link.identity)
    },
    /** The sidebar listed many Sessions' links: read a few never read at all. */
    refreshUnread: (links: readonly LinkedChangeRequest[]) => {
      let asked = 0
      for (const link of links) {
        if (asked >= MAX_UNREAD_REFRESHES_PER_SUMMARIES) break
        if (link.snapshot === null && request(link.identity)) asked += 1
      }
    },
    /** Resolves once nothing is queued or in flight, for a test. */
    settled: () =>
      new Promise<void>((resolve) => {
        if (running === 0 && queue.length === 0) resolve()
        else settled.add(resolve)
      }),
  }
}

type LinkedChangeRequestRefresher = ReturnType<typeof createLinkedChangeRequestRefresher>

let active: LinkedChangeRequestRefresher | null = null

/** After a window's list of one Session's links answered: read the links that need it. */
export function refreshListedLinkedChangeRequests(links: readonly LinkedChangeRequest[]) {
  const refresher = active
  if (refresher !== null && links.length > 0) setImmediate(() => refresher.refreshListed(links))
}

/** After the sidebar's read of many Sessions' links answered: read a few never read at all. */
export function refreshUnreadLinkedChangeRequests(links: readonly LinkedChangeRequest[]) {
  const refresher = active
  if (refresher !== null && links.length > 0) setImmediate(() => refresher.refreshUnread(links))
}

/**
 * Installs the refresher before the Host serves clients; it stops with the Host's scope. A new link
 * is read once; the service and its driver load on the first read, not here.
 */
export const installLinkedChangeRequestRefresh = Effect.gen(function* () {
  const refresher = createLinkedChangeRequestRefresher({
    // Background work, as a watch's reads are: a person's own reads keep their place in the quota.
    read: (target) => changeRequestService().detail({ ...target, background: true }),
    now: () => Date.now(),
    readsWithoutCheckout: (provider) => changeRequestService().readsWithoutCheckout(provider),
  })
  active = refresher
  const release = onChangeRequestLinked((identity) => {
    setImmediate(() => refresher.request(identity))
  })
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      release()
      if (active === refresher) active = null
    }),
  )
  return refresher
})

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
