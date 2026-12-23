import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it, vi } from 'vitest'
import { HiveAncestry } from '../../ports/hive-ancestry'
import {
  ParallelWaggleGroupMaintenance,
  type ParallelWaggleGroupMaintenanceShape,
} from '../../ports/parallel-waggle-group-maintenance'

const hub = vi.hoisted(() => {
  const queue: unknown[] = []
  let wake: (() => void) | null = null
  return {
    push(delivery: unknown) {
      queue.push(delivery)
      wake?.()
    },
    subscription: {
      close: () => undefined,
      next: async () => {
        while (queue.length === 0) {
          await new Promise<void>((resolve) => {
            wake = resolve
          })
        }
        return queue.shift()
      },
    },
  }
})

vi.mock('../session-host-events', () => ({
  tryGetSessionHostEventRuntime: () => ({
    eventHub: {
      cursor: () => ({ hostInstanceId: 'host', sequence: 0 }),
      subscribeAfter: () => ({ status: 'ready', subscription: hub.subscription }),
    },
  }),
}))

import {
  mayChangeParallelWaggleGroup,
  runParallelWaggleBackground,
} from '../parallel-waggle-background'

const COALESCE_WAIT_MS = 700

const transport = (sessionId: string, type: string) => ({
  status: 'event',
  event: {
    cursor: { hostInstanceId: 'host', sequence: 1 },
    timestamp: Date.now(),
    payload: { kind: 'session-transport', sessionId, event: { type } },
  },
})

describe('the Parallel Waggle background upkeep', () => {
  it('only a Session change that can move a group is listened to', () => {
    const payload = (type: string) =>
      fromAny<Parameters<typeof mayChangeParallelWaggleGroup>[0], unknown>({
        kind: 'session-transport',
        sessionId: 's',
        event: { type },
      })
    expect(mayChangeParallelWaggleGroup(payload('agent_start'))).toBe(true)
    expect(mayChangeParallelWaggleGroup(payload('agent_end'))).toBe(true)
    expect(mayChangeParallelWaggleGroup(payload('message_update'))).toBe(false)
  })

  it('recovers at start, and reads a group once for a burst of events of one Session', async () => {
    const changed: string[] = []
    let recovered = 0
    const maintenance: ParallelWaggleGroupMaintenanceShape = {
      sessionChanged: (sessionId) =>
        Effect.sync(() => {
          changed.push(sessionId)
          return sessionId !== 'stranger'
        }),
      recover: () => Effect.sync(() => void (recovered += 1)),
      sweep: () => Effect.void,
    }
    const layer = Layer.mergeAll(
      Layer.succeed(ParallelWaggleGroupMaintenance, ParallelWaggleGroupMaintenance.of(maintenance)),
      Layer.succeed(
        HiveAncestry,
        HiveAncestry.of({
          ancestorsOf: () => Effect.succeed([]),
          ancestorsWithWorkerActivitySince: () => Effect.succeed([]),
        }),
      ),
    )
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* runParallelWaggleBackground
          for (let burst = 0; burst < 5; burst += 1) hub.push(transport('member-1', 'agent_start'))
          hub.push(transport('member-2', 'agent_end'))
          hub.push(transport('member-1', 'message_update'))
          yield* Effect.sleep(COALESCE_WAIT_MS)
        }),
      ).pipe(Effect.provide(layer)),
    )
    expect(recovered).toBe(1)
    expect(changed.toSorted()).toEqual(['member-1', 'member-2'])
  })
})
