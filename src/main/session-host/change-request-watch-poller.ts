import type { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import type { prepareIssueWatchWake } from '../domain/change-request-watch/issue-watch-message'
import type {
  IssueWatchReads,
  readWatchedIssue,
} from '../domain/change-request-watch/issue-watch-observation'
import type { advanceIssueWatch } from '../domain/change-request-watch/issue-watch-progress'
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
import {
  createWatchLiveEvents,
  groupByRequest,
  type HoldLiveEvents,
  readTarget,
  requestKey,
  withWatches,
} from './change-request-watch-live-events'
import { originJson, publishWatchChanged, wakeInput } from './change-request-watch-wake-input'

/*
 * The Session Host's follower of Change request watches (glossary: Change request watch). Each
 * tick it reads every request with a due watch once, through the change-request service, for all
 * the Sessions watching it; records what each watch found; and delivers a watch's pending changes
 * as one Host-written message that starts a Run when its Session is idle, as a Heartbeat does
 * (ADR 0057). While the Session is busy the changes accumulate. The reading, diffing and message
 * writing load on first use (`logic`); a tick with nothing due loads nothing.
 *
 * An issue's watch goes through the same pass (`kind: 'issue'`): its read is the issue tracker
 * service's (`issueReads`), and its events are not followed, since the issue trackers have none.
 *
 * A host whose driver has live events is followed for every request a watch still reads, and an
 * event reads the request at once (change-request-watch-live-events.ts). A host that refuses or
 * drops a stream says nothing, so every watch still polls every `WATCH_POLL_MS`.
 */

const logger = createLogger('change-request-watch')

/** How often the poller looks for due watches and pending wakes. */
export const CHANGE_REQUEST_WATCH_TICK_MS = 30_000
/** How long one pass keeps a watched request's live events open: three passes, so one may slip. */
const WATCH_LIVE_HOLD_MS = 3 * CHANGE_REQUEST_WATCH_TICK_MS

/** What the watch's lazily loaded code offers (github-change-requests-api.ts). */
export interface ChangeRequestWatchLogic {
  readonly readWatchedChangeRequest: typeof readWatchedChangeRequest
  readonly advanceWatch: typeof advanceWatch
  readonly prepareWatchWake: typeof prepareWatchWake
  readonly readWatchedIssue: typeof readWatchedIssue
  readonly advanceIssueWatch: typeof advanceIssueWatch
  readonly prepareIssueWatchWake: typeof prepareIssueWatchWake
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
  /** The issue tracker service's reads, for the watches of issues. */
  readonly issueReads: () => IssueWatchReads
  /** Keeps the request's live events open for `ms` more (the change-request service's hold). */
  readonly holdLiveEvents?: HoldLiveEvents
  readonly deliver: (
    wake: ChangeRequestWatchWake,
  ) => Effect.Effect<ChangeRequestWatchDelivery, unknown, R>
  readonly newKey?: () => string
}

/** The wake for a watch's pending changes, written the way its kind's message is. */
function wakeOf(watch: StoredChangeRequestWatch, logic: ChangeRequestWatchLogic) {
  const input = wakeInput(watch)
  return watch.kind === 'issue' ? logic.prepareIssueWatchWake(input) : logic.prepareWatchWake(input)
}

function removeWatch(watch: StoredChangeRequestWatch) {
  return Effect.gen(function* () {
    const repository = yield* ChangeRequestWatchRepository
    if (
      yield* repository.remove({ sessionId: watch.sessionId, key: watch.key, kind: watch.kind })
    ) {
      publishWatchChanged(watch.sessionId, watch.kind)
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
    const wake = wakeOf(watch, logic)
    yield* repository.finishDelivery({
      sessionId: watch.sessionId,
      key: watch.key,
      kind: watch.kind,
      idempotencyKey: key,
      started,
      commentOnlyWakes: wake?.commentOnlyWakes ?? watch.commentOnlyWakes,
      stateJson: wake?.stateJson ?? watch.stateJson,
      ends: started && (wake?.ends ?? watch.ending !== null),
      now,
    })
    if (started) publishWatchChanged(watch.sessionId, watch.kind)
  })
}

type WatchedRequest = NonNullable<ReturnType<typeof readTarget>>
type WatchStep = (
  input: Parameters<ChangeRequestWatchLogic['advanceWatch']>[0],
  now: number,
) => ReturnType<ChangeRequestWatchLogic['advanceWatch']>

/** Reads the request or issue once and answers how each of its watches advances by the read. */
function readOnce<R>(
  first: StoredChangeRequestWatch,
  request: WatchedRequest,
  states: readonly (string | null)[],
  logic: ChangeRequestWatchLogic,
  deps: ChangeRequestWatchPollerDeps<R>,
) {
  return Effect.promise(async () => {
    if (first.kind === 'issue') {
      const result = await logic.readWatchedIssue(deps.issueReads(), request, states)
      const step: WatchStep = (input, now) => logic.advanceIssueWatch(input, result, now)
      return step
    }
    const result = await logic.readWatchedChangeRequest(deps.reads(), request, states)
    const step: WatchStep = (input, now) => logic.advanceWatch(input, result, now)
    return step
  })
}

/**
 * One read of a request serves every watch of it that still reads. It reads when a watch is due,
 * or at once when the host said the request changed (`changed`).
 */
function readGroup<R>(
  group: readonly StoredChangeRequestWatch[],
  logic: ChangeRequestWatchLogic,
  deps: ChangeRequestWatchPollerDeps<R>,
  changed: ReadonlySet<string>,
  now: number,
) {
  return Effect.gen(function* () {
    const reading = group.filter((watch) => watch.ending === null && !watch.sessionArchived)
    const first = reading[0]
    if (first === undefined) return
    const request = readTarget(first)
    if (request === null) return
    if (!changed.has(requestKey(request)) && !reading.some((watch) => watch.nextReadAt <= now)) {
      return
    }
    const states = reading.map((watch) => watch.stateJson)
    const advance = yield* readOnce(first, request, states, logic, deps)
    const repository = yield* ChangeRequestWatchRepository
    for (const watch of reading) {
      const progress = advance(
        {
          until: watch.watch.until,
          stateJson: watch.stateJson,
          pendingJson: watch.pendingJson,
          failedReads: watch.failedReads,
        },
        now,
      )
      const changed = yield* repository.saveRead(
        { sessionId: watch.sessionId, key: watch.key, kind: watch.kind },
        { ...progress, now },
      )
      if (changed) publishWatchChanged(watch.sessionId, watch.kind)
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
  const live = createWatchLiveEvents(deps.holdLiveEvents, WATCH_LIVE_HOLD_MS)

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
      const wake = wakeOf(watch, logic)
      if (wake === null) {
        if (watch.ending !== null) yield* removeWatch(watch)
        return
      }
      const repository = yield* ChangeRequestWatchRepository
      const idempotencyKey = `change-request-watch:${watch.sessionId}:${newKey()}`
      yield* repository.beginDelivery({
        sessionId: watch.sessionId,
        key: watch.key,
        kind: watch.kind,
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
        kind: watch.kind,
        idempotencyKey,
        started,
        commentOnlyWakes: wake.commentOnlyWakes,
        stateJson: wake.stateJson,
        ends: wake.ends,
        now: deps.now(),
      })
      if (started && wake.ends) publishWatchChanged(watch.sessionId, watch.kind)
      noteOutcome(watch, started ? 'started' : outcome)
    })

  /** One pass: archived Sessions' watches end, due reads run, pending changes are delivered. */
  const tick = Effect.gen(function* () {
    const repository = yield* ChangeRequestWatchRepository
    const watched = yield* live.followWatched
    const working = withWatches(yield* repository.listWorking(deps.now()), watched.ready)
    if (working.length === 0) return
    for (const watch of working.filter((candidate) => candidate.sessionArchived)) {
      yield* removeWatch(watch)
    }
    if (working.every((watch) => watch.sessionArchived)) return
    const logic = yield* Effect.promise(deps.logic)
    const interrupted = working.filter((watch) => watch.deliveringKey !== null)
    for (const watch of interrupted) yield* settleInterrupted(watch, logic, deps.now())
    const reading =
      interrupted.length === 0
        ? working
        : withWatches(yield* repository.listWorking(deps.now()), watched.ready)
    const now = deps.now()
    for (const group of groupByRequest(reading).values()) {
      yield* readGroup(group, logic, deps, watched.changed, now)
    }
    for (const watch of yield* repository.listWorking(deps.now())) {
      if (watch.sessionArchived || watch.deliveringKey !== null) continue
      if (watch.pendingJson !== null || watch.ending !== null) yield* deliver(watch, logic)
    }
  })

  return { tick, readNow: live.readNow }
}
