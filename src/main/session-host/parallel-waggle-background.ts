import { SessionId } from '@shared/types/brand'
import type { SessionHostEventPayload } from '@shared/types/session-host-event'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import { createLogger } from '../logger'
import { mayChangeHiveAncestors } from '../application/hive-ancestor-refresh'
import { HiveAncestry } from '../ports/hive-ancestry'
import { ParallelWaggleGroupMaintenance } from '../ports/parallel-waggle-group-maintenance'
import { tryGetSessionHostEventRuntime } from './session-host-events'

const logger = createLogger('parallel-waggle-background')

/**
 * How long a change waits for more changes before its group is read again. A Run streams many
 * events; the group's summary needs one read after they settle.
 */
const COALESCE_WINDOW = Duration.millis(400)
/** The backstop for what no event announces: a question waiting, a worktree born, a clock running. */
const SWEEP_INTERVAL = Duration.seconds(10)

/** Whether an event may change a member's state, its worktree or its Session's place in the group. */
export function mayChangeParallelWaggleGroup(payload: SessionHostEventPayload) {
  if (payload.kind === 'session-worktree-launch') return true
  if (payload.kind === 'session-list-changed') return payload.catalogOnly !== true
  if (payload.kind === 'session-transport') {
    const { type } = payload.event
    return type === 'agent_start' || type === 'agent_end' || type === 'agent_settled'
  }
  return mayChangeHiveAncestors(payload)
}

/** The Session itself, or the nearest ancestor that is a group's member (a Hive Worker's Attempt). */
function groupSessionOf(sessionId: string) {
  return Effect.gen(function* () {
    const maintenance = yield* ParallelWaggleGroupMaintenance
    if (yield* maintenance.sessionChanged(SessionId(sessionId))) return
    const ancestry = yield* HiveAncestry
    const ancestors = yield* ancestry.ancestorsOf(sessionId).pipe(Effect.orElseSucceed(() => []))
    for (const ancestor of ancestors) {
      if (yield* maintenance.sessionChanged(SessionId(ancestor))) return
    }
  })
}

/**
 * The Host's upkeep of Parallel Waggle groups (ADR 0100): finishes a fan-out or an automatic Fusion
 * a stopped Host left half done, refreshes a group a moment after one of its Sessions changes, and
 * sweeps every group on a timer. Group state lives in SQLite, so a reload loses nothing.
 */
export const runParallelWaggleBackground = Effect.gen(function* () {
  const maintenance = yield* ParallelWaggleGroupMaintenance
  const eventRuntime = tryGetSessionHostEventRuntime()
  yield* Effect.forkScoped(
    maintenance
      .recover()
      .pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() =>
            logger.warn('Parallel Waggle recovery failed', { cause: String(cause) }),
          ),
        ),
      ),
  )
  yield* Effect.forkScoped(
    Effect.forever(
      Effect.sleep(SWEEP_INTERVAL).pipe(
        Effect.andThen(maintenance.sweep()),
        Effect.catchCause((cause) =>
          Effect.sync(() => logger.warn('Parallel Waggle sweep failed', { cause: String(cause) })),
        ),
      ),
    ),
  )
  if (!eventRuntime) return
  const subscribe = () => {
    const result = eventRuntime.eventHub.subscribeAfter()
    return result.status === 'ready' ? result.subscription : null
  }
  let subscription = subscribe()
  yield* Effect.addFinalizer(() => Effect.sync(() => subscription?.close()))
  yield* Effect.forkScoped(
    Effect.gen(function* () {
      const pending = new Set<string>()
      while (true) {
        if (subscription === null) {
          logger.warn(
            'Parallel Waggle could not subscribe to events; retrying after sweep interval',
          )
          yield* Effect.sleep(SWEEP_INTERVAL)
          subscription = subscribe()
          continue
        }
        const active = subscription
        const delivery = yield* Effect.promise(() => active.next())
        if (delivery.status === 'closed') return
        if (delivery.status === 'resync-required') {
          // A missed change shows at the next sweep.
          active.close()
          subscription = subscribe()
          continue
        }
        if (delivery.status !== 'event') continue
        const { payload } = delivery.event
        if (!('sessionId' in payload) || !mayChangeParallelWaggleGroup(payload)) continue
        if (pending.has(payload.sessionId)) continue
        pending.add(payload.sessionId)
        const { sessionId } = payload
        yield* Effect.forkScoped(
          Effect.sleep(COALESCE_WINDOW).pipe(
            Effect.andThen(Effect.sync(() => pending.delete(sessionId))),
            Effect.andThen(groupSessionOf(sessionId)),
            Effect.catchCause((cause) =>
              Effect.sync(() =>
                logger.warn('Could not refresh a Parallel Waggle group', { cause: String(cause) }),
              ),
            ),
          ),
        )
      }
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.sync(() =>
          logger.warn('Parallel Waggle event listener stopped unexpectedly', {
            cause: String(cause),
          }),
        ),
      ),
    ),
  )
})
