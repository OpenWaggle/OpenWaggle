/**
 * An Attempt whose worktree's Workspace setup awaits the person (ADR 0100): its first Run fails
 * before the prompt is sent, as a new worktree's first send does in the composer. The composer's
 * Retry resends the prompt from the window; a Host-launched Attempt has no window copy, so the Host
 * starts it again, when the person asks for it and once the setup no longer holds it.
 */
import { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import {
  createCommand,
  temporaryRoot,
  withGroupService,
  World,
} from './parallel-waggle.test-support'

const root = temporaryRoot()

/** A member whose first Run failed before it held a message. */
function stalled(world: World, ...sessionIds: readonly string[]) {
  for (const sessionId of sessionIds) {
    world.facts.set(sessionId, { run: 'failed', hasMessages: false })
    world.setupHeld.add(sessionId)
  }
}

describe('Parallel Waggle Attempts held back by Workspace setup', () => {
  it('starts an Attempt again when the person retries it, with the group prompt', async () => {
    const world = new World()
    const outcome = await withGroupService(root, world, ({ parts }) =>
      Effect.gen(function* () {
        yield* parts.service.createGroup(createCommand())
        stalled(world, 'session-1')
        world.setupHeld.clear()
        return yield* parts.service.retryAttempt({ sessionId: SessionId('session-1') })
      }),
    )
    expect(outcome.status).toBe('applied')
    expect(world.restarts).toEqual([
      { sessionId: 'session-1', prompt: 'Add the thing\nwith care', attachmentIds: [] },
    ])
  })

  it('names no model when it sends the prompt again, as the Attempt keeps the one it launched with', async () => {
    const world = new World()
    await withGroupService(root, world, ({ parts }) =>
      Effect.gen(function* () {
        yield* parts.service.createGroup(createCommand())
        stalled(world, 'session-1', 'session-2')
        // The retry the person asks for, then the Attempt the person's answer to the setup released.
        world.setupHeld.delete('session-1')
        yield* parts.service.retryAttempt({ sessionId: SessionId('session-1') })
        yield* parts.maintenance.sweep()
        world.setupHeld.clear()
        yield* parts.maintenance.sweep()
      }),
    )
    expect(world.restartInputs.map((input) => input.sessionId).toSorted()).toEqual([
      'session-1',
      'session-2',
    ])
    for (const input of world.restartInputs) {
      expect(input.model).toBeUndefined()
      expect(input.thinkingLevel).toBeUndefined()
    }
  })

  it('refuses a retry of an Attempt that is not stalled before its first message', async () => {
    const world = new World()
    const outcomes = await withGroupService(root, world, ({ parts }) =>
      Effect.gen(function* () {
        yield* parts.service.createGroup(createCommand())
        world.facts.set('session-1', { run: 'failed', hasMessages: true })
        world.facts.set('session-2', { run: 'active', hasMessages: false })
        return [
          yield* parts.service.retryAttempt({ sessionId: SessionId('session-1') }),
          yield* parts.service.retryAttempt({ sessionId: SessionId('session-2') }),
          yield* parts.service.retryAttempt({ sessionId: SessionId('nobody') }),
        ]
      }),
    )
    expect(outcomes.map((outcome) => outcome.status)).toEqual(['refused', 'refused', 'refused'])
    expect(world.restarts).toEqual([])
  })

  it('starts every held Attempt once the person has answered, without a Retry each', async () => {
    const world = new World()
    await withGroupService(root, world, ({ parts }) =>
      Effect.gen(function* () {
        yield* parts.service.createGroup(createCommand())
        stalled(world, 'session-1', 'session-2')
        // Both are held: the sweep waits, the group is failed, nothing starts.
        yield* parts.maintenance.sweep()
        expect(world.restarts).toEqual([])
        // The person answers: the setup no longer holds either Attempt.
        world.setupHeld.clear()
        yield* parts.maintenance.sweep()
        expect(world.restarts.map((restart) => restart.sessionId).toSorted()).toEqual([
          'session-1',
          'session-2',
        ])
        // The Runs are active now: the sweeps that follow start nothing again.
        yield* parts.maintenance.sweep()
        expect(world.restarts).toHaveLength(2)
      }),
    )
  })

  it('starts a released Attempt even before a sweep saw it held, such as after a Host restart', async () => {
    const world = new World()
    await withGroupService(root, world, ({ parts }) =>
      Effect.gen(function* () {
        yield* parts.service.createGroup(createCommand())
        world.facts.set('session-1', { run: 'failed', hasMessages: false })
        world.facts.set('session-2', { run: 'failed', hasMessages: false })
        world.setupReleased.add('session-1')
        world.setupReleased.add('session-2')
        yield* parts.maintenance.sweep()
      }),
    )
    expect(world.restarts.map((restart) => restart.sessionId).toSorted()).toEqual([
      'session-1',
      'session-2',
    ])
  })

  it('starts released sibling Attempts right away when the person retries one Attempt', async () => {
    const world = new World()
    await withGroupService(root, world, ({ parts }) =>
      Effect.gen(function* () {
        yield* parts.service.createGroup(createCommand())
        world.facts.set('session-1', { run: 'failed', hasMessages: false })
        world.facts.set('session-2', { run: 'failed', hasMessages: false })
        world.setupReleased.add('session-2')
        const outcome = yield* parts.service.retryAttempt({ sessionId: SessionId('session-1') })
        expect(outcome.status).toBe('applied')
      }),
    )
    expect(world.restarts.map((restart) => restart.sessionId).toSorted()).toEqual([
      'session-1',
      'session-2',
    ])
  })

  it('does not start again an Attempt that failed for another reason', async () => {
    const world = new World()
    await withGroupService(root, world, ({ parts }) =>
      Effect.gen(function* () {
        yield* parts.service.createGroup(createCommand())
        // Its first Run failed with no message, but the setup never held it (no provider sign-in).
        world.facts.set('session-1', { run: 'failed', hasMessages: false })
        yield* parts.maintenance.sweep()
        yield* parts.maintenance.sweep()
      }),
    )
    expect(world.restarts).toEqual([])
  })

  it('says so when the Host will not start the Attempt again', async () => {
    const world = new World()
    world.refuseRestarts = true
    const outcome = await withGroupService(root, world, ({ parts }) =>
      Effect.gen(function* () {
        yield* parts.service.createGroup(createCommand())
        stalled(world, 'session-1')
        return yield* parts.service.retryAttempt({ sessionId: SessionId('session-1') })
      }),
    )
    expect(outcome).toMatchObject({ status: 'refused', message: 'No.' })
  })
})
