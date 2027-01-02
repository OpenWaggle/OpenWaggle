import type { SessionId } from '@shared/types/brand'
import { SOURCE_CONTROL_PROVIDER_IDS } from '@shared/types/change-request'
import type { ChangeRequestWatchOptions } from '@shared/types/change-request-watch'
import type {
  ChangeRequestWatchRefusal,
  LinkedChangeRequestIdentity,
  LinkedChangeRequestTarget,
  SessionChangeRequestWatch,
  StartChangeRequestWatchResult,
  StopChangeRequestWatchResult,
} from '@shared/types/linked-change-request'
import {
  linkedChangeRequestIdentityOf,
  linkedChangeRequestKey,
} from '@shared/utils/change-request-url'
import { getChangeRequestTerminology } from '@shared/utils/source-control-presentation'
import * as Effect from 'effect/Effect'
import { ChangeRequestWatchRepository } from '../ports/change-request-watch-repository'
import { publishSessionHostEvent } from '../session-host/session-host-events'
import { linkChangeRequest } from './linked-change-requests'

/*
 * Change request watches (glossary: Change request watch): the Host follows one Linked change
 * request for one Session and delivers a Host-written message into it when something the Session
 * should act on happens. These start, stop and list them; the Session Host's poller
 * (`session-host/change-request-watch-poller.ts`) does the following. A watch is not a Scheduled
 * task and never appears among them.
 */

type StartedListener = () => void
const startedListeners = new Set<StartedListener>()

/** Hears of each watch started or changed, so the poller reads a new one without waiting. */
export function onChangeRequestWatchStarted(listener: StartedListener) {
  startedListeners.add(listener)
  return () => {
    startedListeners.delete(listener)
  }
}

/** Tells the poller a watch started or changed, so it reads it without waiting for its tick. */
export function announceWatchStarted() {
  for (const listener of startedListeners) listener()
}

/** A watch change reaches windows as a change of the Session's links, which carry their watch. */
function publishWatchChanged(sessionId: SessionId) {
  publishSessionHostEvent({ kind: 'session-change-requests-changed', sessionId })
}

/** Whether a request's head checks have all finished; null when they could not be read. */
type ChecksFinished = (identity: WatchableIdentity) => Promise<boolean | null>

let readChecksFinished: ChecksFinished | null = null

/**
 * The Session Host's read of a request's checks for a start until they finish
 * (change-request-watch-installer.ts). Without it a start reads nothing, as in a test.
 */
export function installWatchChecksReader(read: ChecksFinished) {
  readChecksFinished = read
  return () => {
    if (readChecksFinished === read) readChecksFinished = null
  }
}

function refused(reason: ChangeRequestWatchRefusal, message: string) {
  const result: StartChangeRequestWatchResult = { status: 'refused', reason, message }
  return result
}

type WatchableIdentity = LinkedChangeRequestIdentity & {
  readonly provider: NonNullable<LinkedChangeRequestIdentity['provider']>
  readonly host: string
  readonly owner: string
  readonly repository: string
  readonly number: number
}

/**
 * A watch until checks finish whose checks have finished would end on its first read with nothing
 * to say, so the start says so instead (a read that fails starts it).
 */
async function finishedChecksRefusal(identity: WatchableIdentity) {
  const finished = await readChecksFinished?.(identity).catch(() => null)
  if (finished !== true) return null
  const noun = getChangeRequestTerminology(identity.provider).singular
  return refused(
    'finished',
    `The checks of this ${noun} have finished, so there is nothing left to wait for.`,
  )
}

/** A request OpenWaggle has a change-request driver for, named in full. */
function isWatchable(identity: LinkedChangeRequestIdentity): identity is WatchableIdentity {
  return (
    SOURCE_CONTROL_PROVIDER_IDS.some((provider) => provider === identity.provider) &&
    identity.host !== null &&
    identity.owner !== null &&
    identity.repository !== null &&
    identity.number !== null
  )
}

/**
 * Starts a watch of a request for a Session, until its checks finish or until it merges or closes.
 * A request the Session has not linked is linked first, as a link by whoever asked. Starting it
 * again changes the end condition and never makes a second watch.
 */
export function startChangeRequestWatch(
  sessionId: SessionId,
  target: LinkedChangeRequestTarget,
  options: ChangeRequestWatchOptions,
) {
  return Effect.gen(function* () {
    const linked = yield* linkChangeRequest(sessionId, target, options.startedBy)
    if (linked.status === 'refused') return refused(linked.reason, linked.message)
    if (linked.status === 'dismissed') {
      return refused('not-watchable', 'This change request was unlinked from the session.')
    }
    const { link } = linked
    const { identity } = link
    if (!isWatchable(identity)) {
      return refused(
        'not-watchable',
        'OpenWaggle can watch pull requests on GitHub and TanStack Source and merge requests on GitLab only.',
      )
    }
    const state = link.snapshot?.state
    if (state === 'merged' || state === 'closed') {
      return refused(
        'finished',
        `This change request is already ${state}, so there is nothing to watch.`,
      )
    }
    if (options.until === 'checks') {
      const finished = yield* Effect.promise(() => finishedChecksRefusal(identity))
      if (finished !== null) return finished
    }
    const repository = yield* ChangeRequestWatchRepository
    const outcome = yield* repository.upsert({
      sessionId,
      key: link.key,
      until: options.until,
      startedBy: options.startedBy,
      now: Date.now(),
    })
    if (outcome === null) return refused('session-not-found', 'This session no longer exists.')
    if (outcome.status !== 'unchanged') {
      publishWatchChanged(sessionId)
      announceWatchStarted()
    }
    const result: StartChangeRequestWatchResult = {
      status: outcome.status,
      link: { ...link, watch: outcome.watch },
      watch: outcome.watch,
    }
    return result
  })
}

/** Stops a Session's watch of a request; the link stays. */
export function stopChangeRequestWatch(sessionId: SessionId, target: LinkedChangeRequestTarget) {
  return Effect.gen(function* () {
    const identity = linkedChangeRequestIdentityOf(target)
    if (!identity) return { status: 'not-watched' } satisfies StopChangeRequestWatchResult
    const repository = yield* ChangeRequestWatchRepository
    const removed = yield* repository.remove({
      sessionId,
      key: linkedChangeRequestKey(identity),
      kind: 'change-request',
    })
    if (!removed) return { status: 'not-watched' } satisfies StopChangeRequestWatchResult
    publishWatchChanged(sessionId)
    return { status: 'stopped' } satisfies StopChangeRequestWatchResult
  })
}

/** A Session's watches, oldest first. */
export function listSessionChangeRequestWatches(sessionId: SessionId) {
  return ChangeRequestWatchRepository.pipe(
    Effect.flatMap((repository) => repository.listForSession(sessionId)),
    Effect.map((watches) =>
      watches
        .filter((stored) => stored.kind === 'change-request')
        .map((stored) => {
          const watch: SessionChangeRequestWatch = {
            sessionId: stored.sessionId,
            key: stored.key,
            identity: stored.identity,
            watch: stored.watch,
          }
          return watch
        }),
    ),
  )
}
