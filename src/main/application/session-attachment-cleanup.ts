import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import { createLogger } from '../logger'
import { makeFiberLocal } from '../utils/fiber-local'
import {
  acquireSessionAttachmentTransition,
  closeSessionAttachmentTransitionLoan,
  closeSessionRemovalTransitionLoan,
  openSessionAttachmentTransitionLoan,
  openSessionRemovalTransitionLoan,
  releaseBorrowedSessionAttachmentTransition,
  type SessionAttachmentTransitionLoan,
  type SettlingWork,
} from './session-attachment-transition-lock'
import { SessionControlAttachmentService } from '../ports/session-control-attachment-service'

const logger = createLogger('session-control/attachment-cleanup')

/**
 * One fiber's hold on a Session's transition. `release` is swapped while the holder steps aside
 * (`releaseSessionAttachmentTransitionWhile`), so the holder's own release frees whichever grant
 * it holds when it finishes.
 */
interface HeldSessionAttachmentTransition {
  release: () => void
  readonly lentBy?: SessionAttachmentTransitionLoan
}

const emptySessionAttachmentTransitions: ReadonlyMap<string, HeldSessionAttachmentTransition> =
  new Map()
// Not inherited: a child fiber may outlive the protected transition. It must acquire its own lock
// rather than inheriting a re-entrancy grant that stops being valid when the parent releases it.
const heldSessionAttachmentTransitions = makeFiberLocal(emptySessionAttachmentTransitions)

/**
 * Serializes the short interval in which Session attachments move from bound capabilities to a
 * durable Run intent against cleanup from the preceding operation. The protected effect must end
 * once its durable intent exists; callers must not hold this semaphore while waiting on a Pi writer
 * unless they lend it to that writer with `lendSessionAttachmentTransitionToSettlingRun`.
 *
 * `settlingRunId` names the Run whose teardown this is, so a holder waiting on that Run's
 * settlement, or a removal of the Session, can admit it.
 */
export function withSessionAttachmentTransition<A, E, R>(
  input: {
    readonly sessionId: string
    readonly effect: Effect.Effect<A, E, R>
    readonly signal?: AbortSignal
  } & SettlingWork,
) {
  return withGrantedSessionAttachmentTransition({ ...input, effect: () => input.effect })
}

/** `withSessionAttachmentTransition` for an effect that depends on which loan, if any, admitted it. */
function withGrantedSessionAttachmentTransition<A, E, R>(
  input: {
    readonly sessionId: string
    readonly effect: (lentBy: SessionAttachmentTransitionLoan | undefined) => Effect.Effect<A, E, R>
    readonly signal?: AbortSignal
  } & SettlingWork,
) {
  const work: SettlingWork =
    input.settlingRunId === undefined ? {} : { settlingRunId: input.settlingRunId }
  return heldSessionAttachmentTransitions.get.pipe(
    Effect.flatMap((heldTransitions) => {
      const reentered = heldTransitions.get(input.sessionId)
      if (reentered) return input.effect(reentered.lentBy)
      return Effect.uninterruptibleMask((restore) =>
        restore(acquireSessionAttachmentTransition(input.sessionId, input.signal, work)).pipe(
          Effect.flatMap((grant) => {
            const held: HeldSessionAttachmentTransition = {
              release: grant.release,
              ...(grant.lentBy === undefined ? {} : { lentBy: grant.lentBy }),
            }
            const nextHeldTransitions = new Map(heldTransitions).set(input.sessionId, held)
            return restore(
              heldSessionAttachmentTransitions.locally(
                input.effect(grant.lentBy),
                nextHeldTransitions,
              ),
            ).pipe(Effect.ensuring(Effect.sync(() => held.release())))
          }),
        ),
      )
    }),
  )
}

/**
 * The pass that removes a Session's unreferenced attachments when a Run that holds no list of its
 * own settles, as an explicit Waggle does. `asRunSettles` is its teardown, named by `runId` so a
 * holder waiting on that Run admits it. A removal's loan runs the pass at once: a removal binds no
 * attachments. A replacement's loan does not: the replacement has bound its attachments and not
 * yet stored the intent that references them, so the pass would delete them. The Run then settles
 * without it, and `afterRunSettled`, run once the Run has settled, takes a fresh transition that
 * queues behind the replacement and runs the pass once its intent is durable.
 */
export function unreferencedAttachmentCleanupForRun(input: {
  readonly sessionId: string
  readonly runId: string
}) {
  let leftUntilSettled = false
  const cleanup = SessionControlAttachmentService.pipe(
    Effect.flatMap((service) => service.cleanupUnreferenced({ sessionId: input.sessionId })),
  )
  return {
    asRunSettles: withGrantedSessionAttachmentTransition({
      sessionId: input.sessionId,
      settlingRunId: input.runId,
      effect: (lentBy) => {
        if (lentBy !== 'settling-run') return cleanup
        leftUntilSettled = true
        return Effect.void
      },
    }),
    afterRunSettled: Effect.suspend(() => {
      if (!leftUntilSettled) return Effect.void
      leftUntilSettled = false
      return withSessionAttachmentTransition({ sessionId: input.sessionId, effect: cleanup })
    }),
  }
}

/**
 * Wait for a Run to settle while this fiber holds the Session's attachment transition. The Run's
 * teardown releases its attachments under the same transition, so waiting without a loan is a
 * deadlock. The loan admits only that Run's teardown; the holder is parked on its settlement, and
 * every other operation stays excluded. A teardown that would remove unreferenced attachments
 * leaves that pass until after the holder (`unreferencedAttachmentCleanupForRun`). Without a held
 * transition the effect runs unchanged.
 */
export function lendSessionAttachmentTransitionToSettlingRun<A, E, R>(input: {
  readonly sessionId: string
  readonly runId: string
  readonly effect: Effect.Effect<A, E, R>
}) {
  return heldSessionAttachmentTransitions.get.pipe(
    Effect.flatMap((heldTransitions) =>
      heldTransitions.has(input.sessionId)
        ? Effect.acquireUseRelease(
            Effect.sync(() => openSessionAttachmentTransitionLoan(input.sessionId, input.runId)),
            () => input.effect,
            () =>
              Effect.sync(() => closeSessionAttachmentTransitionLoan(input.sessionId, input.runId)),
          )
        : input.effect,
    ),
  )
}

/**
 * Wait for all of a Session's work to settle while removing the Session under its attachment
 * transition, which an archive command holds. Every Run's teardown takes that transition before it
 * settles, so an archive of a running Session otherwise waits out its whole bound and fails. The
 * loan admits only teardown of the Session's own Runs, explicit Waggles included: a removal binds
 * no attachments for them to delete. Without a held transition the effect runs unchanged.
 */
export function lendSessionAttachmentTransitionToRemovedSessionRuns<A, E, R>(input: {
  readonly sessionId: string
  readonly effect: Effect.Effect<A, E, R>
}) {
  return heldSessionAttachmentTransitions.get.pipe(
    Effect.flatMap((heldTransitions) =>
      heldTransitions.has(input.sessionId)
        ? Effect.acquireUseRelease(
            Effect.sync(() => openSessionRemovalTransitionLoan(input.sessionId)),
            () => input.effect,
            () => Effect.sync(() => closeSessionRemovalTransitionLoan(input.sessionId)),
          )
        : input.effect,
    ),
  )
}

/**
 * Run `effect` with this fiber's hold on the Session's attachment transition released, then take
 * the transition back before returning its result. For a holder that must wait on a Pi writer for
 * as long as a turn takes, such as a promotion waiting for Pi to incorporate its steer: holding
 * the transition meanwhile kept every other change to the Session waiting for minutes. The effect
 * runs as an ordinary non-holder, so any transition it needs it acquires itself. Without a held
 * transition the effect runs unchanged.
 */
export function releaseSessionAttachmentTransitionWhile<A, E, R>(input: {
  readonly sessionId: string
  readonly effect: Effect.Effect<A, E, R>
}) {
  return heldSessionAttachmentTransitions.get.pipe(
    Effect.flatMap((heldTransitions) => {
      const held = heldTransitions.get(input.sessionId)
      // A borrowed grant belongs to its lender; stepping aside would not free the Session.
      if (!held || held.release === releaseBorrowedSessionAttachmentTransition) return input.effect
      const withoutSession = new Map(heldTransitions)
      withoutSession.delete(input.sessionId)
      return Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const release = held.release
          held.release = releaseBorrowedSessionAttachmentTransition
          release()
          const exit = yield* Effect.exit(
            restore(heldSessionAttachmentTransitions.locally(input.effect, withoutSession)),
          )
          const grant = yield* acquireSessionAttachmentTransition(input.sessionId).pipe(
            Effect.orDie,
          )
          held.release = grant.release
          return yield* exit
        }),
      )
    }),
  )
}

export function releaseSessionControlAttachments(input: {
  readonly attachmentIds: readonly string[]
  readonly sessionId: string
  readonly ownerCallerId: string
}) {
  return withSessionAttachmentTransition({
    sessionId: input.sessionId,
    effect: SessionControlAttachmentService.pipe(
      Effect.flatMap((service) => service.release(input)),
    ),
  })
}

export function preserveOutcomeAfterAttachmentCleanup<A, E, R, E2, R2>(input: {
  readonly effect: Effect.Effect<A, E, R>
  readonly cleanup: Effect.Effect<void, E2, R2>
  readonly operation: 'command' | 'promotion' | 'run'
  readonly sessionId: string
}) {
  const cleanup = input.cleanup.pipe(
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        logger.error('Attachment cleanup failed after the authoritative outcome was decided.', {
          cause: Cause.pretty(cause),
          operation: input.operation,
          sessionId: input.sessionId,
        })
      }),
    ),
  )
  return input.effect.pipe(Effect.ensuring(cleanup))
}
