import { SessionId, SupportedModelId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import {
  createCommand,
  FUSION_MODEL,
  temporaryRoot,
  withGroupService,
  World,
} from './parallel-waggle.test-support'

const root = temporaryRoot()

const AUTO = {
  autoFuse: true,
  fusionModel: SupportedModelId(FUSION_MODEL),
  fusionThinkingLevel: 'high',
} as const

const fusionLaunches = (world: World) =>
  world.launches.filter((launch) => launch.model === FUSION_MODEL)

describe('Parallel Waggle reads (ADR 0100)', () => {
  it('writes, publishes and fuses nothing when a window lists or opens a group', async () => {
    const world = new World()
    const seen = await withGroupService(root, world, ({ parts, sql }) =>
      Effect.gen(function* () {
        const created = yield* parts.service.createGroup(createCommand({ fusion: AUTO }))
        if (created.status !== 'applied' || created.group === null) throw new Error('no group')
        const { id } = created.group
        const events = world.events.length
        world.facts.set('session-1', { run: 'failed' })
        const listed = yield* parts.service.listGroups()
        const opened = yield* parts.service.getGroup(id)
        const states = yield* sql<{ readonly state: string }>`
          SELECT state FROM parallel_waggle_members WHERE session_id = 'session-1'`
        return { events, listed, opened, states, fusions: fusionLaunches(world).length }
      }),
    )
    expect(seen.listed[0]?.members.find((member) => member.state === 'failed')).toBeDefined()
    expect(seen.opened?.members).toHaveLength(3)
    expect(world.events).toHaveLength(seen.events)
    expect(seen.states[0]?.state).not.toBe('failed')
    expect(seen.fusions).toBe(0)
    expect(fusionLaunches(world)).toHaveLength(0)
  })

  it('leaves a group that fell under two members for the upkeep to end', async () => {
    const world = new World()
    await withGroupService(root, world, ({ parts }) =>
      Effect.gen(function* () {
        yield* parts.service.createGroup(createCommand())
        world.facts.set('session-1', { archived: true })
        world.facts.set('session-2', { archived: true })
        expect(yield* parts.service.listGroups()).toEqual([])
        expect(world.events.some((event) => event.type === 'removed')).toBe(false)
        yield* parts.maintenance.sweep()
        expect(world.events.at(-1)).toMatchObject({ type: 'removed' })
      }),
    )
  })
})

describe('Parallel Waggle upkeep (ADR 0100)', () => {
  it('launches a member the Host could not launch, at the next sweep and not only at a restart', async () => {
    const world = new World()
    world.failLaunches = 1
    const states = await withGroupService(root, world, ({ parts }) =>
      Effect.gen(function* () {
        const created = yield* parts.service.createGroup(createCommand())
        if (created.status !== 'applied') throw new Error('no group')
        const before = world.launches.length
        // Two members run, one is planned: the group is not done.
        const status = created.group?.status
        yield* parts.maintenance.sweep()
        const after = yield* parts.service.listGroups()
        return { before, status, members: after[0]?.members.length, groupStatus: after[0]?.status }
      }),
    )
    expect(states.before).toBe(2)
    expect(states.status).toBe('running')
    expect(states.members).toBe(3)
    expect(world.launches).toHaveLength(3)
  })

  it('does not call the group done, nor fuse it, while a member is still planned', async () => {
    const world = new World()
    world.failLaunches = 1
    await withGroupService(root, world, ({ parts }) =>
      Effect.gen(function* () {
        const created = yield* parts.service.createGroup(createCommand({ fusion: AUTO }))
        if (created.status !== 'applied') throw new Error('no group')
        world.failLaunches = 1
        // The planned member keeps failing; the two launched ones are done.
        const listed = yield* parts.service.listGroups()
        expect(listed[0]?.status).toBe('running')
        yield* parts.maintenance.sweep()
        expect(fusionLaunches(world)).toHaveLength(0)
      }),
    )
  })

  it('keeps an automatic Fusion claimed after its Session was deleted, across a restart', async () => {
    const world = new World()
    await withGroupService(root, world, ({ parts, rebuild, sql }) =>
      Effect.gen(function* () {
        const created = yield* parts.service.createGroup(createCommand({ fusion: AUTO }))
        if (created.status !== 'applied') throw new Error('no group')
        yield* parts.maintenance.sweep()
        expect(fusionLaunches(world)).toHaveLength(1)
        // The person deleted the Fusion's Session: its member row went with it.
        yield* sql`DELETE FROM parallel_waggle_members WHERE role = 'fusion'`
        const restarted = rebuild()
        yield* restarted.maintenance.recover()
        yield* restarted.maintenance.sweep()
        const rows = yield* sql<{ readonly auto_fusion_state: string }>`
          SELECT auto_fusion_state FROM parallel_waggle_groups`
        expect(rows[0]?.auto_fusion_state).toBe('started')
      }),
    )
    expect(fusionLaunches(world)).toHaveLength(1)
  })

  it('records the Fusion on the claim in the transaction that plans it', async () => {
    const world = new World()
    await withGroupService(root, world, ({ parts, sql }) =>
      Effect.gen(function* () {
        yield* parts.service.createGroup(createCommand({ fusion: AUTO }))
        yield* parts.maintenance.sweep()
        const rows = yield* sql<{
          readonly auto_fusion_member_id: string | null
          readonly auto_fusion_claimed_at: number | null
        }>`SELECT auto_fusion_member_id, auto_fusion_claimed_at FROM parallel_waggle_groups`
        const fusion = yield* sql<{ readonly id: string }>`
          SELECT id FROM parallel_waggle_members WHERE role = 'fusion'`
        expect(rows[0]?.auto_fusion_member_id).toBe(fusion[0]?.id)
        expect(rows[0]?.auto_fusion_claimed_at).not.toBeNull()
      }),
    )
  })

  it('leaves a settled group to Session events, and takes it up again when one of its Sessions changes', async () => {
    const world = new World()
    await withGroupService(root, world, ({ parts }) =>
      Effect.gen(function* () {
        yield* parts.service.createGroup(createCommand())
        yield* parts.maintenance.sweep()
        world.factsReads = 0
        yield* parts.maintenance.sweep()
        expect(world.factsReads).toBe(0)
        world.facts.set('session-1', { run: 'active', activeRunId: 'run-1' })
        yield* parts.maintenance.sessionChanged(SessionId('session-1'))
        expect(world.factsReads).toBeGreaterThan(0)
        world.factsReads = 0
        yield* parts.maintenance.sweep()
        expect(world.factsReads).toBeGreaterThan(0)
      }),
    )
  })

  it('makes one group when two create commands with one key arrive together', async () => {
    const world = new World()
    const [first, second] = await withGroupService(root, world, ({ parts }) =>
      Effect.all(
        [parts.service.createGroup(createCommand()), parts.service.createGroup(createCommand())],
        { concurrency: 'unbounded' },
      ),
    )
    expect(first.status === 'applied' && second.status === 'applied').toBe(true)
    expect(world.launches).toHaveLength(3)
  })

  it('stops the Runs of the Attempts it launched before it archives them, when fan-out falls short', async () => {
    const world = new World()
    world.facts.set('session-1', { run: 'active', activeRunId: 'run-1' })
    world.refuseLaunchAt = 2
    const pair = createCommand({
      models: [
        {
          model: SupportedModelId('anthropic/claude-sonnet-5-5'),
          thinkingLevel: 'low',
          attempts: 2,
        },
      ],
    })
    const outcome = await withGroupService(root, world, ({ parts }) =>
      parts.service.createGroup(pair),
    )
    expect(outcome).toMatchObject({ status: 'refused', code: 'model-unavailable' })
    expect(world.interrupted).toEqual(['session-1'])
    expect(world.archived).toEqual(['session-1'])
  })
})
