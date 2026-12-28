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

  function enter(sessionId: string, name: string, order: string[], settlesForRemoval: boolean) {
    return Effect.runPromise(
      withSessionAttachmentTransition({
        sessionId,
        ...(settlesForRemoval ? { settlesForRemoval } : {}),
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

    const followUp = enter(sessionId, 'follow-up', order, false)
    await enter(sessionId, 'teardown', order, true)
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

    const teardown = enter(sessionId, 'teardown', order, true)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(order).toEqual([])

    finish.resolve()
    await Promise.all([holder, teardown])
    expect(order).toEqual(['holder', 'teardown'])
  })

  it('does not admit a removal-only teardown under the loan of a replacement', async () => {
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

    const teardown = enter(sessionId, 'waggle-teardown', order, true)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(order).toEqual([])

    finish.resolve()
    await Promise.all([holder, teardown])
    expect(order).toEqual(['replaced', 'waggle-teardown'])
  })
})
