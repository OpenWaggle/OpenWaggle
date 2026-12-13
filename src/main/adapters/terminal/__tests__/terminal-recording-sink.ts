import type { TerminalEventPayload } from '@shared/types/terminal'
import * as Effect from 'effect/Effect'
import type { TerminalEventSinkShape } from '../../../ports/terminal-event-sink'

/** A sink that records events and moves, with a delivery count the test sets. */
export function makeRecordingSink() {
  const recordedEvents: TerminalEventPayload[] = []
  const recordedMoves: (readonly [string, string])[] = []
  let nextMoveError: Error | null = null
  let deliveryCount = 1
  const sink: TerminalEventSinkShape = {
    emit: (payload) =>
      Effect.sync(() => {
        recordedEvents.push(payload)
        return deliveryCount
      }),
    attach: () => Effect.void,
    detach: () => Effect.succeed(true),
    move: (fromKey, toKey) =>
      Effect.sync(() => {
        if (nextMoveError !== null) {
          const error = nextMoveError
          nextMoveError = null
          throw error
        }
        recordedMoves.push([fromKey, toKey])
      }),
    detachSurface: () => Effect.succeed([]),
    bindConnection: () => Effect.void,
    publishActivity: () => undefined,
  }
  return {
    recordedEvents,
    recordedMoves,
    sink,
    failNextMove: (error: Error) => {
      nextMoveError = error
    },
    setDeliveryCount: (count: number) => {
      deliveryCount = count
    },
  }
}
