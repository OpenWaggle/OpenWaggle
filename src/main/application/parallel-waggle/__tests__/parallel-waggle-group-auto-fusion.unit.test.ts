import { SessionId, SupportedModelId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import {
  createCommand,
  FUSION_MODEL,
  lastFolder,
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

describe('Parallel Waggle automatic Fusion (ADR 0100)', () => {
  it('starts once every Attempt is finished, including its Hive Workers, and only once', async () => {
    const world = new World()
    world.facts.set('session-2', { run: 'active', activeRunId: 'run-2' })
    const seen = await withGroupService(root, world, ({ parts }) =>
      Effect.gen(function* () {
        const created = yield* parts.service.createGroup(createCommand({ fusion: AUTO }))
        if (created.status !== 'applied' || created.group === null) throw new Error('no group')
        const { id } = created.group
        yield* parts.service.getGroup(id)
        const whileRunning = fusionLaunches(world).length
        world.facts.set('session-2', { run: 'completed' })
        world.facts.set('session-3', { descendantRunActive: true })
        yield* parts.service.getGroup(id)
        const whileWorkerRuns = fusionLaunches(world).length
        world.facts.set('session-3', {})
        yield* parts.service.getGroup(id)
        yield* parts.maintenance.sweep()
        yield* parts.maintenance.sweep()
        return { whileRunning, whileWorkerRuns }
      }),
    )
    expect(seen).toEqual({ whileRunning: 0, whileWorkerRuns: 0 })
    expect(fusionLaunches(world)).toHaveLength(1)
    expect(fusionLaunches(world)[0]?.thinkingLevel).toBe('high')
  })

  it('waits while an Attempt needs the person', async () => {
    const world = new World()
    world.facts.set('session-1', { pendingInteraction: true })
    await withGroupService(root, world, ({ parts }) =>
      Effect.gen(function* () {
        yield* parts.service.createGroup(createCommand({ fusion: AUTO }))
        yield* parts.maintenance.sweep()
      }),
    )
    expect(fusionLaunches(world)).toHaveLength(0)
  })

  it('fuses only the Attempts that are done, and skips when fewer than two are', async () => {
    const some = new World()
    some.facts.set('session-3', { run: 'failed' })
    await withGroupService(root, some, ({ parts }) =>
      Effect.gen(function* () {
        yield* parts.service.createGroup(createCommand({ fusion: AUTO }))
        yield* parts.maintenance.sweep()
      }),
    )
    expect(fusionLaunches(some)).toHaveLength(1)
    expect(fusionLaunches(some)[0]?.prompt).not.toContain('Attempt 3')

    const few = new World()
    few.facts.set('session-1', { run: 'failed' })
    few.facts.set('session-2', { run: 'failed' })
    await withGroupService(root, few, ({ parts }) =>
      Effect.gen(function* () {
        yield* parts.service.createGroup(createCommand({ fusion: AUTO }))
        yield* parts.maintenance.sweep()
        yield* parts.maintenance.sweep()
      }),
    )
    expect(fusionLaunches(few)).toHaveLength(0)
  })

  it('does not fuse by itself when automatic Fusion is off', async () => {
    const world = new World()
    await withGroupService(root, world, ({ parts }) =>
      Effect.gen(function* () {
        yield* parts.service.createGroup(createCommand())
        yield* parts.maintenance.sweep()
      }),
    )
    expect(fusionLaunches(world)).toHaveLength(0)
  })
})

describe('Parallel Waggle restart recovery (ADR 0100)', () => {
  it('launches the members a stopped Host never launched, and answers the same replay', async () => {
    const world = new World()
    world.failLaunches = 3
    const first = await withGroupService(root, world, ({ parts }) =>
      parts.service.createGroup(createCommand()),
    )
    // The group is written and nothing launched: the Host is busy.
    expect(first).toMatchObject({ status: 'applied', group: { members: [] } })
    expect(world.launches).toHaveLength(0)
    const group = await withGroupService(
      root,
      world,
      ({ rebuild }) =>
        Effect.gen(function* () {
          const restarted = rebuild()
          yield* restarted.maintenance.recover()
          const groups = yield* restarted.service.listGroups()
          return groups[0]
        }),
      lastFolder.path,
    )
    expect(world.launches).toHaveLength(3)
    expect(group?.members).toHaveLength(3)
    // The same launch keys, so a Host that had launched one would have replayed it.
    expect(new Set(world.launches.map((launch) => launch.idempotencyKey)).size).toBe(3)
  })

  it('keeps an automatic Fusion that was claimed once, and plans one that was claimed but lost', async () => {
    const world = new World()
    const result = await withGroupService(root, world, ({ parts, rebuild, sql, ctx }) =>
      Effect.gen(function* () {
        const created = yield* parts.service.createGroup(createCommand({ fusion: AUTO }))
        if (created.status !== 'applied' || created.group === null) throw new Error('no group')
        // A Host that stopped after the claim and before the Fusion was planned.
        yield* ctx.repository.claimAutoFusion(created.group.id, Date.now())
        const restarted = rebuild()
        yield* restarted.maintenance.recover()
        const afterRecovery = fusionLaunches(world).length
        // A restart after the Fusion exists changes nothing.
        yield* rebuild().maintenance.recover()
        const rows = yield* sql<{
          readonly auto_fusion_state: string
        }>`SELECT auto_fusion_state FROM parallel_waggle_groups`
        return { afterRecovery, rows }
      }),
    )
    expect(result.afterRecovery).toBe(1)
    expect(fusionLaunches(world)).toHaveLength(1)
    expect(result.rows[0]?.auto_fusion_state).toBe('started')
  })

  it('tells the windows about a Session event of a member, and ignores any other Session', async () => {
    const world = new World()
    const changed = await withGroupService(root, world, ({ parts }) =>
      Effect.gen(function* () {
        yield* parts.service.createGroup(createCommand())
        world.events.length = 0
        world.facts.set('session-1', { run: 'active', activeRunId: 'run-1' })
        const member = yield* parts.maintenance.sessionChanged(SessionId('session-1'))
        const stranger = yield* parts.maintenance.sessionChanged(SessionId('other'))
        return { member, stranger }
      }),
    )
    expect(changed).toEqual({ member: true, stranger: false })
    expect(world.events).toHaveLength(1)
    expect(world.events[0]).toMatchObject({ type: 'upserted', group: { status: 'running' } })
  })
})
