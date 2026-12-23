import type { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import type { prepareWatchWake } from '../domain/change-request-watch/watch-message'
import type {
  readWatchedChangeRequest,
  WatchReads,
} from '../domain/change-request-watch/watch-observation'
import type { advanceWatch } from '../domain/change-request-watch/watch-progress'
import { createLogger } from '../logger'
import {
  ChangeRequestWatchRepository,
  type StoredChangeRequestWatch,
} from '../ports/change-request-watch-repository'
import { publishSessionHostEvent } from './session-host-events'

/*
 * The Session Host's follower of Change request watches (glossary: Change request watch). Each
 * tick it reads every request with a due watch once, through the change-request service, for all
 * the Sessions watching it; records what each watch found; and delivers a watch's pending changes
 * as one Host-written message that starts a Run when its Session is idle, as a Heartbeat does
 * (ADR 0057). While the Session is busy the changes accumulate. The reading, diffing and message
 * writing load on first use (`logic`); a tick with nothing due loads nothing.
 *
 * Seam: the driver contract's `liveEvents` capability would let a host push "this request
 * changed"; no driver offers it yet, so the watch polls every `WATCH_POLL_MS`.
 */

const logger = createLogger('change-request-watch')

/** How often the poller looks for due watches and pending wakes. */
export const CHANGE_REQUEST_WATCH_TICK_MS = 30_000

/** What the watch's lazily loaded code offers (github-change-requests-api.ts). */
export interface ChangeRequestWatchLogic {
  readonly readWatchedChangeRequest: typeof readWatchedChangeRequest
  readonly advanceWatch: typeof advanceWatch
  readonly prepareWatchWake: typeof prepareWatchWake
}

/** How a wake went: a Run started, the Session was busy (try again), or it may not be woken. */
export type ChangeRequestWatchDelivery = 'started' | 'busy' | 'refused'

export interface ChangeRequestWatchWake {
  readonly sessionId: SessionId
  readonly idempotencyKey: string
  readonly text: string
}

export interface ChangeRequestWatchPollerDeps<R> {
  readonly now: () => number
  readonly logic: () => Promise<ChangeRequestWatchLogic>
  readonly reads: () => WatchReads
  readonly deliver: (
    wake: ChangeRequestWatchWake,
  ) => Effect.Effect<ChangeRequestWatchDelivery, unknown, R>
  readonly newKey?: () => string
}

function publishWatchChanged(sessionId: SessionId) {
  publishSessionHostEvent({ kind: 'session-change-requests-changed', sessionId })
}

function originJson(watch: StoredChangeRequestWatch) {
  return JSON.stringify({
    url: watch.identity.url,
    number: watch.identity.number,
    title: watch.title,
  })
}

function wakeInput(watch: StoredChangeRequestWatch) {
  return {
    stateJson: watch.stateJson,
    pendingJson: watch.pendingJson,
    ending: watch.ending,
    commentOnlyWakes: watch.commentOnlyWakes,
    until: watch.watch.until,
    request: {
      url: watch.identity.url,
      number: watch.identity.number,
      title: watch.title,
      provider: watch.identity.provider,
    },
  }
}

function groupByRequest(watches: readonly StoredChangeRequestWatch[]) {
  const groups = new Map<string, StoredChangeRequestWatch[]>()
  for (const watch of watches) {
    const group = groups.get(watch.key) ?? []
    group.push(watch)
    groups.set(watch.key, group)
  }
  return groups
}

function removeWatch(watch: StoredChangeRequestWatch) {
  return Effect.gen(function* () {
    const repository = yield* ChangeRequestWatchRepository
    if (yield* repository.remove({ sessionId: watch.sessionId, key: watch.key })) {
      publishWatchChanged(watch.sessionId)
    }
  })
}

/** A wake a previous Host started and did not record: its Run exists, or it never began. */
function settleInterrupted(
  watch: StoredChangeRequestWatch,
  logic: ChangeRequestWatchLogic,
  now: number,
) {
  return Effect.gen(function* () {
    const repository = yield* ChangeRequestWatchRepository
    const key = watch.deliveringKey
    if (key === null) return
    const started = yield* repository.wakeStarted({
      sessionId: watch.sessionId,
      idempotencyKey: key,
    })
    const wake = logic.prepareWatchWake(wakeInput(watch))
    yield* repository.finishDelivery({
      sessionId: watch.sessionId,
      key: watch.key,
      idempotencyKey: key,
      started,
      commentOnlyWakes: wake?.commentOnlyWakes ?? watch.commentOnlyWakes,
      stateJson: wake?.stateJson ?? watch.stateJson,
      ends: started && (wake?.ends ?? watch.ending !== null),
      now,
    })
    if (started) publishWatchChanged(watch.sessionId)
  })
}

/** The request a watch reads, when OpenWaggle has a driver for its host. */
function readTarget(watch: StoredChangeRequestWatch) {
  const { identity } = watch
  if (
    (identity.provider !== 'github' && identity.provider !== 'gitlab') ||
    identity.host === null ||
    identity.owner === null ||
    identity.repository === null ||
    identity.number === null
  ) {
    return null
  }
  return {
    repository: {
      provider: identity.provider,
      host: identity.host,
      owner: identity.owner,
      repository: identity.repository,
    },
    number: identity.number,
  }
}

/** One read of a request serves every watch of it that still reads. */
function readGroup(
  group: readonly StoredChangeRequestWatch[],
  logic: ChangeRequestWatchLogic,
  reads: () => WatchReads,
  now: number,
) {
  return Effect.gen(function* () {
    const reading = group.filter((watch) => watch.ending === null && !watch.sessionArchived)
    const first = reading[0]
    if (first === undefined || !reading.some((watch) => watch.nextReadAt <= now)) return
    const request = readTarget(first)
    if (request === null) return
    const result = yield* Effect.promise(() =>
      logic.readWatchedChangeRequest(
        reads(),
        request,
        reading.map((watch) => watch.stateJson),
      ),
    )
    const repository = yield* ChangeRequestWatchRepository
    for (const watch of reading) {
      const progress = logic.advanceWatch(
        {
          until: watch.watch.until,
          stateJson: watch.stateJson,
          pendingJson: watch.pendingJson,
          failedReads: watch.failedReads,
        },
        result,
        now,
      )
      const changed = yield* repository.saveRead(watch.sessionId, watch.key, { ...progress, now })
      if (changed) publishWatchChanged(watch.sessionId)
    }
  })
}

function sendWake<R>(deps: ChangeRequestWatchPollerDeps<R>, wake: ChangeRequestWatchWake) {
  return deps.deliver(wake).pipe(
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        logger.warn('A change request watch wake failed', {
          sessionId: wake.sessionId,
          cause: String(cause),
        })
        return 'busy' as const
      }),
    ),
  )
}

export function createChangeRequestWatchPoller<R>(deps: ChangeRequestWatchPollerDeps<R>) {
  const newKey = deps.newKey ?? (() => globalThis.crypto.randomUUID())
  /** Watches whose refused wake was logged, so a refusal is logged once. */
  const refusalLogged = new Set<string>()

  const noteOutcome = (watch: StoredChangeRequestWatch, outcome: ChangeRequestWatchDelivery) => {
    const id = `${watch.sessionId}\u0000${watch.key}`
    if (outcome === 'started') {
      refusalLogged.delete(id)
      return
    }
    if (outcome !== 'refused' || refusalLogged.has(id)) return
    refusalLogged.add(id)
    logger.info('A change request watch could not wake its Session', {
      sessionId: watch.sessionId,
    })
  }

  /** Delivers a watch's pending changes, or ends a watch that has nothing left to say. */
  const deliver = (watch: StoredChangeRequestWatch, logic: ChangeRequestWatchLogic) =>
    Effect.gen(function* () {
      const wake = logic.prepareWatchWake(wakeInput(watch))
      if (wake === null) {
        if (watch.ending !== null) yield* removeWatch(watch)
        return
      }
      const repository = yield* ChangeRequestWatchRepository
      const idempotencyKey = `change-request-watch:${watch.sessionId}:${newKey()}`
      yield* repository.beginDelivery({
        sessionId: watch.sessionId,
        key: watch.key,
        idempotencyKey,
        originJson: originJson(watch),
        now: deps.now(),
      })
      const outcome = yield* sendWake(deps, {
        sessionId: watch.sessionId,
        idempotencyKey,
        text: wake.text,
      })
      // A delivery that failed after its Run was committed still started it.
      const started =
        outcome === 'started' ||
        (yield* repository.wakeStarted({ sessionId: watch.sessionId, idempotencyKey }))
      yield* repository.finishDelivery({
        sessionId: watch.sessionId,
        key: watch.key,
        idempotencyKey,
        started,
        commentOnlyWakes: wake.commentOnlyWakes,
        stateJson: wake.stateJson,
        ends: wake.ends,
        now: deps.now(),
      })
      if (started && wake.ends) publishWatchChanged(watch.sessionId)
      noteOutcome(watch, started ? 'started' : outcome)
    })

  /** One pass: archived Sessions' watches end, due reads run, pending changes are delivered. */
  const tick = Effect.gen(function* () {
    const repository = yield* ChangeRequestWatchRepository
    const working = yield* repository.listWorking(deps.now())
    if (working.length === 0) return
    for (const watch of working.filter((candidate) => candidate.sessionArchived)) {
      yield* removeWatch(watch)
    }
    if (working.every((watch) => watch.sessionArchived)) return
    const logic = yield* Effect.promise(deps.logic)
    const interrupted = working.filter((watch) => watch.deliveringKey !== null)
    for (const watch of interrupted) yield* settleInterrupted(watch, logic, deps.now())
    const reading = interrupted.length === 0 ? working : yield* repository.listWorking(deps.now())
    const now = deps.now()
    for (const group of groupByRequest(reading).values()) {
      yield* readGroup(group, logic, deps.reads, now)
    }
    for (const watch of yield* repository.listWorking(deps.now())) {
      if (watch.sessionArchived || watch.deliveringKey !== null) continue
      if (watch.pendingJson !== null || watch.ending !== null) yield* deliver(watch, logic)
    }
  })

  return { tick }
}
