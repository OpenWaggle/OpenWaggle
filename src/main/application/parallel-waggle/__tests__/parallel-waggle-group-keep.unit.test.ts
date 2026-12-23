import type { ParallelWaggleGroupId, ParallelWaggleMemberId } from '@shared/types/brand'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as TestClock from 'effect/testing/TestClock'
import { describe, expect, it } from 'vitest'
import { RUN_CLEAR_WAIT_MS } from '../parallel-waggle-keep'
import {
  createCommand,
  memberIdAt,
  temporaryRoot,
  unknownMemberId,
  withGroupService,
  World,
} from './parallel-waggle.test-support'

const root = temporaryRoot()

/** A group of three Attempts (session-1..3) and the member ids of session-1 and the rest. */
const setup = <A>(
  world: World,
  body: (input: {
    readonly groupId: ParallelWaggleGroupId
    readonly memberIds: readonly ParallelWaggleMemberId[]
    readonly parts: Parameters<Parameters<typeof withGroupService>[2]>[0]['parts']
  }) => Effect.Effect<A, unknown>,
) =>
  withGroupService(root, world, ({ parts }) =>
    Effect.gen(function* () {
      const created = yield* parts.service.createGroup(createCommand())
      if (created.status !== 'applied' || created.group === null) throw new Error('no group')
      return yield* body({
        groupId: created.group.id,
        memberIds: created.createdMemberIds,
        parts,
      })
    }),
  )

describe('Parallel Waggle Keep (ADR 0100, ADR 0060)', () => {
  it('archives every other member, removes a clean worktree at once and keeps one with changes', async () => {
    const world = new World()
    world.diffs.set('/worktrees/session-3', { additions: 4, deletions: 1, files: 2 })
    const outcome = await setup(world, ({ groupId, memberIds, parts }) =>
      parts.service.keep({
        groupId,
        memberId: memberIdAt(memberIds, 0),
        removeOtherWorktrees: false,
      }),
    )
    expect(outcome).toEqual({
      status: 'applied',
      keptSessionId: 'session-1',
      worktrees: {
        removed: 1,
        kept: 1,
        keptReasons: ['It has changes and was not asked to be removed.'],
      },
    })
    expect(world.archived).toEqual(['session-2', 'session-3'])
    expect(world.removed).toEqual([{ worktreePath: '/worktrees/session-2', force: false }])
    expect(world.snapshots).toEqual([])
    // One member left is an ordinary Session: the group is gone.
    expect(world.events.at(-1)).toMatchObject({ type: 'removed', reason: 'dissolved' })
  })

  it('snapshots a worktree with changes to its hidden ref, then removes it, when asked to', async () => {
    const world = new World()
    world.diffs.set('/worktrees/session-3', { additions: 4, deletions: 1, files: 2 })
    const outcome = await setup(world, ({ groupId, memberIds, parts }) =>
      parts.service.keep({
        groupId,
        memberId: memberIdAt(memberIds, 0),
        removeOtherWorktrees: true,
      }),
    )
    expect(outcome).toMatchObject({ status: 'applied', worktrees: { removed: 2, kept: 0 } })
    expect(world.snapshots).toEqual([
      { workingPath: '/worktrees/session-3', sessionId: 'session-3' },
    ])
    expect(world.removed).toEqual([
      { worktreePath: '/worktrees/session-2', force: false },
      { worktreePath: '/worktrees/session-3', force: true },
    ])
  })

  it('keeps a worktree Git refuses to remove, and one it cannot measure', async () => {
    const world = new World()
    world.removalRefusal = 'It is in use.'
    world.diffs.set('/worktrees/session-3', null)
    const outcome = await setup(world, ({ groupId, memberIds, parts }) =>
      parts.service.keep({
        groupId,
        memberId: memberIdAt(memberIds, 0),
        removeOtherWorktrees: false,
      }),
    )
    expect(outcome).toMatchObject({
      worktrees: {
        removed: 0,
        kept: 2,
        keptReasons: ['It is in use.', 'It could not be checked for changes.'],
      },
    })
  })

  it('says why a worktree stayed although it was asked to go', async () => {
    const world = new World()
    world.removalRefusal = 'notes.txt is marked skip-worktree and has edits.'
    world.diffs.set('/worktrees/session-3', { additions: 4, deletions: 1, files: 2 })
    const outcome = await setup(world, ({ groupId, memberIds, parts }) =>
      parts.service.keep({
        groupId,
        memberId: memberIdAt(memberIds, 0),
        removeOtherWorktrees: true,
      }),
    )
    expect(outcome).toMatchObject({
      worktrees: {
        removed: 0,
        kept: 2,
        keptReasons: [world.removalRefusal, world.removalRefusal],
      },
    })
  })

  it('stops a member that is still running before it archives it', async () => {
    const world = new World()
    world.facts.set('session-2', { run: 'active', activeRunId: 'run-9' })
    await setup(world, ({ groupId, memberIds, parts }) =>
      parts.service.keep({
        groupId,
        memberId: memberIdAt(memberIds, 0),
        removeOtherWorktrees: false,
      }),
    )
    expect(world.interrupted).toEqual(['session-2'])
  })

  it('refuses a member outside the group or a group that is gone', async () => {
    const world = new World()
    const outcomes = await setup(world, ({ groupId, parts }) =>
      Effect.gen(function* () {
        const first = yield* parts.service.keep({
          groupId,
          memberId: unknownMemberId,
          removeOtherWorktrees: false,
        })
        yield* parts.service.archiveGroup({ groupId })
        const second = yield* parts.service.keep({
          groupId,
          memberId: unknownMemberId,
          removeOtherWorktrees: false,
        })
        return [first, second]
      }),
    )
    expect(outcomes).toMatchObject([
      { status: 'refused', code: 'member-not-found' },
      { status: 'refused', code: 'group-not-active' },
    ])
  })

  it('archives the whole group and leaves every worktree on disk', async () => {
    const world = new World()
    const outcome = await setup(world, ({ groupId, parts }) =>
      parts.service.archiveGroup({ groupId }),
    )
    expect(outcome).toMatchObject({ status: 'applied', group: null })
    expect(world.archived).toEqual(['session-1', 'session-2', 'session-3'])
    expect(world.removed).toEqual([])
    expect(world.events.at(-1)).toMatchObject({ type: 'removed', reason: 'archived' })
  })

  it('detaches a member, which stays an ordinary Session, and dissolves a group left with one', async () => {
    const world = new World()
    const [first, second] = await setup(world, ({ groupId, memberIds, parts }) =>
      Effect.gen(function* () {
        const one = yield* parts.service.detachMember({
          groupId,
          memberId: memberIdAt(memberIds, 0),
        })
        const two = yield* parts.service.detachMember({
          groupId,
          memberId: memberIdAt(memberIds, 1),
        })
        return [one, two] as const
      }),
    )
    expect(first).toMatchObject({ status: 'applied', group: { members: [{}, {}] } })
    expect(second).toMatchObject({ status: 'applied', group: null })
    expect(world.archived).toEqual([])
    expect(world.events.at(-1)).toMatchObject({ type: 'removed', reason: 'dissolved' })
  })

  it('drops a group whose Sessions are archived outside it', async () => {
    const world = new World()
    const group = await setup(world, ({ groupId, parts }) =>
      Effect.gen(function* () {
        world.facts.set('session-1', { archived: true })
        world.facts.set('session-2', { archived: true })
        const read = yield* parts.service.getGroup(groupId)
        // A read ends nothing: the Host's upkeep does.
        const eventsAfterRead = world.events.length
        yield* parts.maintenance.sweep()
        return { read, eventsAfterRead }
      }),
    )
    expect(group.read).toBeNull()
    expect(world.events).toHaveLength(group.eventsAfterRead + 1)
    expect(world.events.at(-1)).toMatchObject({ type: 'removed', reason: 'dissolved' })
  })

  it('renames an active group and refuses a blank title', async () => {
    const world = new World()
    const [renamed, blank] = await setup(world, ({ groupId, parts }) =>
      Effect.gen(function* () {
        const ok = yield* parts.service.renameGroup({ groupId, title: '  Custom title  ' })
        const bad = yield* parts.service.renameGroup({ groupId, title: '   ' })
        return [ok, bad] as const
      }),
    )
    expect(renamed).toMatchObject({ status: 'applied', group: { title: 'Custom title' } })
    expect(blank).toMatchObject({ status: 'refused', code: 'invalid-selection' })
    expect(world.events.at(-1)).toMatchObject({
      type: 'upserted',
      group: { title: 'Custom title' },
    })
  })

  describe('a member whose Run is still stopping', () => {
    const keepFirst = (world: World, removeOtherWorktrees: boolean) =>
      setup(world, ({ groupId, memberIds, parts }) =>
        Effect.gen(function* () {
          const keep = yield* Effect.forkChild(
            parts.service.keep({
              groupId,
              memberId: memberIdAt(memberIds, 0),
              removeOtherWorktrees,
            }),
          )
          // The member's reads run on real I/O, so the clock moves in steps between turns of the loop.
          for (let step = 0; step < 50; step += 1) {
            yield* TestClock.adjust(Duration.millis(RUN_CLEAR_WAIT_MS / 20))
            yield* Effect.promise(() => new Promise((resolve) => setImmediate(resolve)))
          }
          return yield* Fiber.join(keep)
        }).pipe(Effect.provide(TestClock.layer())),
      )

    it('waits for the Run to clear before it measures, snapshots and removes the worktree', async () => {
      const world = new World()
      world.diffs.set('/worktrees/session-3', { additions: 4, deletions: 1, files: 2 })
      world.facts.set('session-3', { run: 'active', activeRunId: 'run-session-3' })
      world.runClearsAfterReads.set('session-3', 3)
      const outcome = await keepFirst(world, true)
      expect(world.interrupted).toEqual(['session-3'])
      expect(outcome).toMatchObject({ status: 'applied', worktrees: { removed: 2, kept: 0 } })
      expect(world.snapshots).toEqual([
        { workingPath: '/worktrees/session-3', sessionId: 'session-3' },
      ])
      // Three reads after the interrupt, each a poll that waited.
      expect(world.runClearsAfterReads.get('session-3')).toBeLessThan(0)
    })

    it('keeps the worktree, untouched, when the Run is still active after the bounded wait', async () => {
      const world = new World()
      world.diffs.set('/worktrees/session-3', { additions: 4, deletions: 1, files: 2 })
      world.facts.set('session-3', { run: 'active', activeRunId: 'run-session-3' })
      world.stuckRuns.add('session-3')
      const outcome = await keepFirst(world, true)
      expect(outcome).toMatchObject({
        status: 'applied',
        worktrees: { removed: 1, kept: 1, keptReasons: ['Its Run was still stopping.'] },
      })
      expect(world.snapshots).toEqual([])
      expect(world.removed).toEqual([{ worktreePath: '/worktrees/session-2', force: false }])
    })
  })
})
