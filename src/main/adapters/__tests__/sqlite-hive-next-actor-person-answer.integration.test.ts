import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  closeHiveNextActorHost,
  message,
  openHiveNextActorHost,
  readDelegation,
  setWorkerState,
  withHost,
} from './sqlite-hive-next-actor.test-support'

function latestReason() {
  return withHost((sql) =>
    sql<{ readonly reason: string; readonly actor_session_id: string }>`
      SELECT reason, actor_session_id FROM delegation_state_transitions
      WHERE delegation_id = ${'delegation-worker'} ORDER BY id DESC LIMIT 1
    `.pipe(Effect.map((rows) => rows[0])),
  )
}

// ADR 0059, amended 2026-12-14: the person can answer a stuck Worker from its own chat.
describe("Hive next actor: the person answers a Worker's request for help", () => {
  beforeEach(openHiveNextActorHost)
  afterEach(closeHiveNextActorHost)

  it.each(['gui:local-user', 'local-user:machine-1'])(
    'clears the request when %s messages the Worker',
    async (callerId) => {
      await withHost((sql) => setWorkerState(sql, 'needs_attention'))
      expect(await withHost(readDelegation)).toMatchObject({
        next: { nextActor: 'user', reason: 'stuck' },
      })
      const answer = await withHost(() => message(callerId, `person-${callerId}`))
      expect(answer.outcome.effect).toBe('started-run')
      expect(await withHost(readDelegation)).toMatchObject({
        state: 'working',
        cause: null,
        transitions: [
          'working>needs_attention:session-agent:worker:run-w',
          `needs_attention>working:${callerId}`,
        ],
      })
      expect(await latestReason()).toEqual({
        reason: 'The person answered with a message.',
        actor_session_id: 'worker',
      })
    },
  )

  it('keeps the request for a Scheduled task firing as the person', async () => {
    await withHost((sql) => setWorkerState(sql, 'needs_attention'))
    const fired = await withHost(() => message('gui:local-user', 'scheduled-task-run:run-7'))
    expect(fired.outcome.effect).toBe('started-run')
    expect(await withHost(readDelegation)).toMatchObject({
      state: 'needs_attention',
      cause: 'worker_request',
    })
  })
})
