/**
 * A Session belongs to at most one Parallel Waggle group, for good (ADR 0100): a member row holds
 * it whatever its membership or its group's status. Ask other models answers `source-not-eligible`
 * for a held Session before it forks, and when it loses a race it archives the forks it made. The
 * forks a failed ask or a crash leaves are archived, or sent the message on a replay.
 */
import { ParallelWaggleGroupId, ParallelWaggleMemberId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { insertSession } from '../../../services/__tests__/database-migrations.test-harness'
import { makeParallelWaggleGroupService } from '../parallel-waggle-group-service'
import {
  ASK_SOURCE,
  askCommand,
  askSource,
  askWorld,
} from './parallel-waggle-ask-fixtures.test-support'
import { temporaryRoot, withGroupService } from './parallel-waggle.test-support'

const root = temporaryRoot()

/** Asks about the source, then lets `change` happen to its member row, then asks again. */
function askTwice(
  change: (input: {
    readonly sql: Parameters<Parameters<typeof withGroupService>[2]>[0]['sql']
  }) => Effect.Effect<unknown, unknown>,
) {
  const world = askWorld(askSource())
  const outcomes = withGroupService(root, world, ({ sql, parts }) =>
    Effect.gen(function* () {
      yield* insertSession(sql, ASK_SOURCE)
      const first = yield* parts.service.askOtherModels(askCommand())
      yield* change({ sql })
      const second = yield* parts.service.askOtherModels(askCommand({ idempotencyKey: 'ask-2' }))
      return { first, second }
    }),
  )
  return { world, outcomes }
}

describe('Ask other models on a Session a member row holds', () => {
  it.each([
    [
      'after the group was Kept (its other Attempts archived, the group ended)',
      "UPDATE parallel_waggle_members SET membership = 'archived' WHERE session_id <> 'source-1'",
      "UPDATE parallel_waggle_groups SET status = 'archived'",
    ],
    [
      'after the Session was detached',
      "UPDATE parallel_waggle_members SET membership = 'detached' WHERE session_id = 'source-1'",
      'SELECT 1',
    ],
    [
      'after its group was archived',
      'SELECT 1',
      "UPDATE parallel_waggle_groups SET status = 'archived'",
    ],
    [
      'after its group dissolved',
      'SELECT 1',
      "UPDATE parallel_waggle_groups SET status = 'dissolved'",
    ],
  ])('refuses %s, before it forks anything', async (_name, memberChange, groupChange) => {
    const { world, outcomes } = askTwice(({ sql }) =>
      Effect.gen(function* () {
        yield* sql.unsafe(memberChange)
        yield* sql.unsafe(groupChange)
      }),
    )
    const { first, second } = await outcomes
    expect(first.status).toBe('applied')
    expect(second).toMatchObject({ status: 'refused', code: 'source-not-eligible' })
    expect(world.ask.forks).toHaveLength(2)
    expect(world.restarts).toHaveLength(2)
  })

  it('refuses a Session whose group Keep ended, whichever Attempt was kept', async () => {
    const world = askWorld(askSource())
    const second = await withGroupService(root, world, ({ sql, parts }) =>
      Effect.gen(function* () {
        yield* insertSession(sql, ASK_SOURCE)
        const first = yield* parts.service.askOtherModels(askCommand())
        if (first.status !== 'applied' || first.group === null) throw new Error('no group')
        const kept = first.group.members.find((member) => member.sessionId === ASK_SOURCE)
        if (kept === undefined) throw new Error('The source did not join.')
        const outcome = yield* parts.service.keep({
          groupId: first.group.id,
          memberId: ParallelWaggleMemberId(kept.id),
          removeOtherWorktrees: false,
        })
        expect(outcome.status).toBe('applied')
        return yield* parts.service.askOtherModels(askCommand({ idempotencyKey: 'ask-2' }))
      }),
    )
    expect(second).toMatchObject({ status: 'refused', code: 'source-not-eligible' })
    expect(world.ask.forks).toHaveLength(2)
  })

  it('answers source-not-eligible, and archives its forks, when a second ask wins the Session first', async () => {
    const world = askWorld(askSource())
    world.ask.forkDelayMs = 10
    const outcomes = await withGroupService(root, world, ({ sql, parts }) =>
      Effect.gen(function* () {
        yield* insertSession(sql, ASK_SOURCE)
        return yield* Effect.all(
          [
            parts.service.askOtherModels(askCommand({ idempotencyKey: 'ask-a' })),
            parts.service.askOtherModels(askCommand({ idempotencyKey: 'ask-b' })),
          ],
          { concurrency: 2 },
        )
      }),
    )
    const statuses = outcomes.map((outcome) => outcome.status).toSorted()
    expect(statuses).toEqual(['applied', 'refused'])
    const lost = outcomes.find((outcome) => outcome.status === 'refused')
    expect(lost).toMatchObject({ code: 'source-not-eligible' })
    // Each ask made two forks; the loser's are archived, the winner's were sent the message.
    expect(world.ask.forks).toHaveLength(4)
    expect(world.archived).toHaveLength(2)
    expect(world.restarts).toHaveLength(2)
    expect(world.restarts.map((restart) => restart.sessionId)).not.toContain(world.archived[0])
  })

  it('archives the forks when the group cannot be written, and writes no group', async () => {
    const world = askWorld(askSource())
    const result = await withGroupService(root, world, ({ sql, ctx }) =>
      Effect.gen(function* () {
        yield* insertSession(sql, ASK_SOURCE)
        const broken = makeParallelWaggleGroupService({
          ...ctx,
          repository: { ...ctx.repository, insertGroup: () => Effect.die(new Error('disk full')) },
        })
        const exit = yield* Effect.exit(broken.service.askOtherModels(askCommand()))
        const groups = yield* ctx.repository.listActiveGroups()
        return { failed: exit._tag === 'Failure', groups }
      }),
    )
    expect(result.failed).toBe(true)
    expect(result.groups).toEqual([])
    expect(world.archived).toEqual(['session-1', 'session-2'])
    expect(world.restarts).toEqual([])
  })

  it('archives the forks that could not be sent the message, whatever the rest of the group does', async () => {
    const world = askWorld(askSource())
    world.refuseRestarts = true
    const [outcome] = await ask(world)
    expect(outcome).toMatchObject({ status: 'refused', code: 'model-unavailable' })
    expect(world.archived).toEqual(['session-1', 'session-2'])
  })

  it('sends the message to a fork a crash left unsent when the same command is replayed', async () => {
    const world = askWorld(askSource())
    const replayed = await withGroupService(root, world, ({ sql, ctx, parts }) =>
      Effect.gen(function* () {
        yield* insertSession(sql, ASK_SOURCE)
        // The Host stops after the group is written and before any fork is sent the message.
        const crashing = makeParallelWaggleGroupService({
          ...ctx,
          sessions: { ...ctx.sessions, restart: () => Effect.die(new Error('crash')) },
        })
        const crashed = yield* Effect.exit(crashing.service.askOtherModels(askCommand()))
        expect(crashed._tag).toBe('Failure')
        const written = yield* ctx.repository.findGroupByKey('ask-1')
        expect(written?.id).toEqual(expect.any(String))
        // Neither fork has run: the facts read as a Session that never started.
        world.facts.set('session-1', { run: 'none', hasMessages: true })
        world.facts.set('session-2', { run: 'none', hasMessages: true })
        const again = yield* parts.service.askOtherModels(askCommand())
        // A third replay finds both running: nothing is sent twice.
        const third = yield* parts.service.askOtherModels(askCommand())
        return { again, third, groupId: ParallelWaggleGroupId(written?.id ?? '') }
      }),
    )
    expect(replayed.again.status).toBe('applied')
    expect(replayed.third.status).toBe('applied')
    expect(world.ask.forks).toHaveLength(2)
    expect(world.restarts.map((restart) => [restart.sessionId, restart.prompt])).toEqual([
      ['session-1', 'Fix the login bug'],
      ['session-2', 'Fix the login bug'],
    ])
  })
})

function ask(world: ReturnType<typeof askWorld>) {
  return withGroupService(root, world, ({ sql, parts }) =>
    Effect.gen(function* () {
      yield* insertSession(sql, ASK_SOURCE)
      return [yield* parts.service.askOtherModels(askCommand())]
    }),
  )
}
