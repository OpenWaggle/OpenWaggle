import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import {
  lendSessionAttachmentTransitionToRemovedSessionRuns,
  lendSessionAttachmentTransitionToSettlingRun,
  withSessionAttachmentTransition,
} from '../session-attachment-cleanup'

describe("lending the transition to a removed Session's Runs", () => {
  /** Holds the transition, lends it while `loaned` runs, then keeps holding it for `after`. */
  function holdAndLend(
    sessionId: string,
    lend: typeof lendSessionAttachmentTransitionToRemovedSessionRuns,
    loaned: Effect.Effect<void, Error>,
    after: Effect.Effect<void> = Effect.void,
  ) {
    return withSessionAttachmentTransition({
      sessionId,
      effect: Effect.exit(lend({ sessionId, effect: loaned })).pipe(Effect.andThen(after)),
    })
  }

  /** Enters the transition as the teardown of `settlingRunId`, or else as an ordinary operation. */
  function enter(sessionId: string, name: string, order: string[], settlingRunId?: string) {
    return Effect.runPromise(
      withSessionAttachmentTransition({
        sessionId,
        ...(settlingRunId === undefined ? {} : { settlingRunId }),
        effect: Effect.sync(() => order.push(name)),
      }),
    )
  }

  it('admits teardown and keeps any other transition waiting', async () => {
    const sessionId = 'session-removal-loan'
    const order: string[] = []
    const lent = Promise.withResolvers<void>()
    const finish = Promise.withResolvers<void>()
    const holder = Effect.runPromise(
      holdAndLend(
        sessionId,
        lendSessionAttachmentTransitionToRemovedSessionRuns,
        Effect.promise(async () => {
          lent.resolve()
          await finish.promise
          order.push('removed')
        }),
      ),
    )
    await lent.promise

    const followUp = enter(sessionId, 'follow-up', order)
    await enter(sessionId, 'teardown', order, 'run-waggle')
    expect(order).toEqual(['teardown'])

    finish.resolve()
    await Promise.all([holder, followUp])
    expect(order).toEqual(['teardown', 'removed', 'follow-up'])
  })

  it('closes the loan when the removal fails, while the transition is still held', async () => {
    const sessionId = 'session-failed-removal-loan'
    const order: string[] = []
    const failed = Promise.withResolvers<void>()
    const finish = Promise.withResolvers<void>()
    const holder = Effect.runPromise(
      holdAndLend(
        sessionId,
        lendSessionAttachmentTransitionToRemovedSessionRuns,
        Effect.fail(new Error('The Runs did not stop.')),
        Effect.promise(async () => {
          failed.resolve()
          await finish.promise
          order.push('holder')
        }),
      ),
    )
    await failed.promise

    const teardown = enter(sessionId, 'teardown', order, 'run-waggle')
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(order).toEqual([])

    finish.resolve()
    await Promise.all([holder, teardown])
    expect(order).toEqual(['holder', 'teardown'])
  })

  it("admits under a replacement's loan only the teardown of the Run it waits on", async () => {
    const sessionId = 'session-replacement-loan'
    const order: string[] = []
    const lent = Promise.withResolvers<void>()
    const finish = Promise.withResolvers<void>()
    const holder = Effect.runPromise(
      holdAndLend(
        sessionId,
        (input) => lendSessionAttachmentTransitionToSettlingRun({ ...input, runId: 'run-waggle' }),
        Effect.promise(async () => {
          lent.resolve()
          await finish.promise
          order.push('replaced')
        }),
      ),
    )
    await lent.promise

    const otherTeardown = enter(sessionId, 'other-teardown', order, 'run-other')
    await enter(sessionId, 'waggle-teardown', order, 'run-waggle')
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(order).toEqual(['waggle-teardown'])

    finish.resolve()
    await Promise.all([holder, otherTeardown])
    expect(order).toEqual(['waggle-teardown', 'replaced', 'other-teardown'])
  })
})
