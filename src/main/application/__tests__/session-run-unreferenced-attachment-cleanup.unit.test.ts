import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { SessionControlAttachmentService } from '../../ports/session-control-attachment-service'
import {
  lendSessionAttachmentTransitionToRemovedSessionRuns,
  lendSessionAttachmentTransitionToSettlingRun,
  unreferencedAttachmentCleanupForRun,
  withSessionAttachmentTransition,
} from '../session-attachment-cleanup'

describe("a Run's unreferenced attachment pass", () => {
  /** The Run's teardown, its settlement, then what it left until after settling. */
  function settleRun(sessionId: string, events: string[], onSettled: () => void = () => undefined) {
    const cleanup = unreferencedAttachmentCleanupForRun({ sessionId, runId: 'run-waggle' })
    return Effect.runPromise(
      cleanup.asRunSettles.pipe(
        Effect.andThen(Effect.sync(() => events.push('run-settled'))),
        Effect.andThen(Effect.sync(onSettled)),
        Effect.andThen(cleanup.afterRunSettled),
        Effect.provideService(
          SessionControlAttachmentService,
          fromPartial({ cleanupUnreferenced: () => Effect.sync(() => events.push('pass')) }),
        ),
      ),
    )
  }

  it("settles under a replacement's loan and runs the pass once the replacement is durable", async () => {
    const sessionId = 'session-replaced-waggle'
    const events: string[] = []
    const runSettled = Promise.withResolvers<void>()
    const finish = Promise.withResolvers<void>()
    const replacement = Effect.runPromise(
      withSessionAttachmentTransition({
        sessionId,
        effect: Effect.gen(function* () {
          events.push('replacement-bound')
          yield* lendSessionAttachmentTransitionToSettlingRun({
            sessionId,
            runId: 'run-waggle',
            effect: Effect.promise(() => runSettled.promise),
          })
          yield* Effect.promise(() => finish.promise)
          events.push('replacement-durable')
        }),
      }),
    )
    const run = settleRun(sessionId, events, () => runSettled.resolve())
    await runSettled.promise
    const other = Effect.runPromise(
      withSessionAttachmentTransition({
        sessionId,
        effect: Effect.sync(() => events.push('other')),
      }),
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    // The Run settled without the pass, and nothing else entered the replacement's transition.
    expect(events).toEqual(['replacement-bound', 'run-settled'])

    finish.resolve()
    await Promise.all([replacement, run, other])
    expect(events.slice(0, 3)).toEqual(['replacement-bound', 'run-settled', 'replacement-durable'])
    expect(events.slice(3).toSorted()).toEqual(['other', 'pass'])
  })

  it("runs the pass at once under a removal's loan", async () => {
    const sessionId = 'session-removed-waggle'
    const events: string[] = []
    const runDone = Promise.withResolvers<void>()
    await Effect.runPromise(
      withSessionAttachmentTransition({
        sessionId,
        effect: lendSessionAttachmentTransitionToRemovedSessionRuns({
          sessionId,
          effect: Effect.promise(() => settleRun(sessionId, events).then(() => runDone.resolve())),
        }).pipe(Effect.andThen(Effect.sync(() => events.push('removed')))),
      }),
    )
    await runDone.promise
    expect(events).toEqual(['pass', 'run-settled', 'removed'])
  })

  it('runs the pass once in its own transition when nothing lends one', async () => {
    const events: string[] = []
    await settleRun('session-settled-waggle', events)
    expect(events).toEqual(['pass', 'run-settled'])
  })
})
