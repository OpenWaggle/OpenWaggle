/**
 * The capabilities and scope of the caller a group runs for, with its ceiling, reach every Session
 * the Host makes or messages for it (ADR 0106).
 */
import { ParallelWaggleMemberId, SessionId, SupportedModelId } from '@shared/types/brand'
import type { ParallelWaggleGroupSummary } from '@shared/types/parallel-waggle'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import type { ParallelWaggleCommandCaller } from '../../../ports/parallel-waggle-service'
import { insertSession } from '../../../services/__tests__/database-migrations.test-harness'
import {
  ASK_CHECKPOINT,
  ASK_SOURCE,
  askCommand,
  askSource,
} from './parallel-waggle-ask-fixtures.test-support'
import {
  createCommand,
  FUSION_MODEL,
  temporaryRoot,
  withGroupService,
  World,
} from './parallel-waggle.test-support'

const root = temporaryRoot()

const PROJECT_SCOPED = {
  authorizationCeiling: 'yolo',
  authority: {
    capabilities: ['sessions:create', 'sessions:start', 'sessions:read'],
    scope: { projectPaths: ['/projects/app'], exportRoots: ['/work'] },
    workingDirectory: '/work',
  },
} as const satisfies ParallelWaggleCommandCaller

const NARROWER = {
  authorizationCeiling: 'ask-for-approval',
  authority: {
    capabilities: ['sessions:create', 'sessions:start'],
    scope: { projectPaths: ['/projects/app'], exportRoots: ['/work/sub'] },
  },
} as const satisfies ParallelWaggleCommandCaller

/** What `retry` asks of a caller: `sessions:message`, here on a single Session. */
const MESSAGE_ONLY = {
  authorizationCeiling: 'ask-for-approval',
  authority: {
    capabilities: ['sessions:message'],
    scope: { sessionIds: ['session-1'] },
  },
} as const satisfies ParallelWaggleCommandCaller

function fuseCommand(group: ParallelWaggleGroupSummary, key = 'fuse-1') {
  return {
    idempotencyKey: key,
    groupId: group.id,
    memberIds: group.members.slice(0, 2).map((member) => ParallelWaggleMemberId(member.id)),
    model: SupportedModelId(FUSION_MODEL),
    thinkingLevel: 'high',
  } as const
}

function storedHold(sql: Parameters<Parameters<typeof withGroupService>[2]>[0]['sql']) {
  return sql<{
    readonly authorization_ceiling: string | null
    readonly authority_json: string | null
  }>`
    SELECT authorization_ceiling, authority_json FROM parallel_waggle_groups`
}

describe('the authority a group’s Sessions are made with', () => {
  it('hands every launch of a group a scoped yolo caller started its scope and capabilities, and the ceiling', async () => {
    const world = new World()
    world.failLaunches = 1
    await withGroupService(root, world, ({ parts }) =>
      Effect.gen(function* () {
        yield* parts.service.createGroup(createCommand(), PROJECT_SCOPED)
        // The sweep repeats the launch that failed, with no caller.
        yield* parts.maintenance.sweep()
      }),
    )
    expect(world.launches).toHaveLength(3)
    for (const launch of world.launches) {
      expect(launch.authorizationCeiling).toBe('yolo')
      expect(launch.authority).toEqual(PROJECT_SCOPED.authority)
    }
  })

  it('hands the forks and the first message of Ask other models the same', async () => {
    const world = new World()
    world.ask.sources.set(ASK_SOURCE, askSource())
    await withGroupService(root, world, ({ sql, parts }) =>
      Effect.gen(function* () {
        yield* insertSession(sql, ASK_SOURCE)
        yield* parts.service.askOtherModels(askCommand(), PROJECT_SCOPED)
      }),
    )
    expect(world.ask.forks.map((fork) => fork.authority)).toEqual([
      PROJECT_SCOPED.authority,
      PROJECT_SCOPED.authority,
    ])
    expect(world.restartInputs.map((restart) => restart.authority)).toEqual([
      PROJECT_SCOPED.authority,
      PROJECT_SCOPED.authority,
    ])
  })

  it('holds nothing back for a group the person started', async () => {
    const world = new World()
    await withGroupService(root, world, ({ parts }) => parts.service.createGroup(createCommand()))
    expect(world.launches.map((launch) => launch.authority ?? null)).toEqual([null, null, null])
  })

  it('narrows a group to what both callers allow when a narrower caller fuses in it', async () => {
    const world = new World()
    const rows = await withGroupService(root, world, ({ parts, sql }) =>
      Effect.gen(function* () {
        const created = yield* parts.service.createGroup(createCommand(), PROJECT_SCOPED)
        if (created.status !== 'applied' || created.group === null) throw new Error('no group')
        const fused = yield* parts.service.startFusion(fuseCommand(created.group), NARROWER)
        expect(fused.status).toBe('applied')
        return yield* storedHold(sql)
      }),
    )
    const [row] = rows
    expect(row?.authorization_ceiling).toBe('ask-for-approval')
    expect(JSON.parse(row?.authority_json ?? 'null')).toEqual({
      capabilities: ['sessions:create', 'sessions:start'],
      scope: { projectPaths: ['/projects/app'], exportRoots: ['/work/sub'] },
      workingDirectory: '/work',
    })
    expect(world.launches.at(-1)?.authority?.capabilities).toEqual([
      'sessions:create',
      'sessions:start',
    ])
  })

  it('narrows only the ceiling when a message-only caller retries an Attempt, so the group still launches', async () => {
    const world = new World()
    world.failLaunches = 1
    const rows = await withGroupService(root, world, ({ parts, sql }) =>
      Effect.gen(function* () {
        const created = yield* parts.service.createGroup(createCommand())
        if (created.status !== 'applied' || created.group === null) throw new Error('no group')
        world.facts.set('session-1', { run: 'failed', hasMessages: false })
        const retried = yield* parts.service.retryAttempt(
          { sessionId: SessionId('session-1') },
          MESSAGE_ONLY,
        )
        expect(retried).toMatchObject({ status: 'applied' })
        // The retried Attempt ran and finished. Then the window's Fuse, and the sweep's relaunch
        // of the member that never launched.
        world.facts.set('session-1', {})
        const launchedIds = created.group.members
          .filter((member) => member.sessionId !== null)
          .map((member) => ParallelWaggleMemberId(member.id))
        const fused = yield* parts.service.startFusion({
          ...fuseCommand(created.group),
          memberIds: launchedIds,
        })
        expect(fused).toMatchObject({ status: 'applied' })
        yield* parts.maintenance.sweep()
        return yield* storedHold(sql)
      }),
    )
    expect(rows[0]?.authorization_ceiling).toBe('ask-for-approval')
    // A person's group takes no authority from a caller that only messages.
    expect(rows[0]?.authority_json).toBeNull()
    expect(world.restartInputs.map((restart) => restart.authority ?? null)).toEqual([null])
    expect(world.restartInputs[0]?.authorizationCeiling).toBe('ask-for-approval')
    const launchedAfter = world.launches.slice(2)
    expect(launchedAfter.length).toBeGreaterThanOrEqual(2)
    for (const launch of launchedAfter) {
      expect(launch.authority ?? null).toBeNull()
      expect(launch.authorizationCeiling).toBe('ask-for-approval')
    }
  })

  it('keeps the authority of a group a profile started when a message-only caller retries in it', async () => {
    const world = new World()
    const rows = await withGroupService(root, world, ({ parts, sql }) =>
      Effect.gen(function* () {
        yield* parts.service.createGroup(createCommand(), PROJECT_SCOPED)
        world.facts.set('session-1', { run: 'failed', hasMessages: false })
        yield* parts.service.retryAttempt({ sessionId: SessionId('session-1') }, MESSAGE_ONLY)
        return yield* storedHold(sql)
      }),
    )
    expect(rows[0]?.authorization_ceiling).toBe('ask-for-approval')
    expect(JSON.parse(rows[0]?.authority_json ?? 'null')).toEqual(PROJECT_SCOPED.authority)
    expect(world.restartInputs[0]?.authority).toEqual(PROJECT_SCOPED.authority)
  })

  it('holds the group to a fuse caller only once the Fusion’s launch is not refused', async () => {
    const world = new World()
    const rows = await withGroupService(root, world, ({ parts, sql }) =>
      Effect.gen(function* () {
        const created = yield* parts.service.createGroup(createCommand(), PROJECT_SCOPED)
        if (created.status !== 'applied' || created.group === null) throw new Error('no group')
        world.refuseLaunches = true
        const fused = yield* parts.service.startFusion(fuseCommand(created.group), NARROWER)
        expect(fused).toMatchObject({ status: 'refused', code: 'model-unavailable' })
        return yield* storedHold(sql)
      }),
    )
    expect(rows[0]?.authorization_ceiling).toBe('yolo')
    expect(JSON.parse(rows[0]?.authority_json ?? 'null')).toEqual(PROJECT_SCOPED.authority)
  })

  it('leaves the group as it was when the caller’s fuse or retry is refused', async () => {
    const world = new World()
    const result = await withGroupService(root, world, ({ parts, sql }) =>
      Effect.gen(function* () {
        const created = yield* parts.service.createGroup(createCommand(), PROJECT_SCOPED)
        if (created.status !== 'applied' || created.group === null) throw new Error('no group')
        const before = yield* storedHold(sql)
        const fuse = yield* parts.service.startFusion(
          { ...fuseCommand(created.group), memberIds: [ParallelWaggleMemberId('no-such-member')] },
          NARROWER,
        )
        // Its run finished: there is nothing to send again.
        const retry = yield* parts.service.retryAttempt(
          { sessionId: SessionId('session-1') },
          NARROWER,
        )
        return { before, fuse, retry, after: yield* storedHold(sql) }
      }),
    )
    expect(result.fuse).toMatchObject({ status: 'refused', code: 'invalid-selection' })
    expect(result.retry).toMatchObject({ status: 'refused', code: 'member-not-retryable' })
    expect(result.before[0]?.authorization_ceiling).toBe('yolo')
    expect(result.after).toEqual(result.before)
  })
})

describe('Ask other models when no new Attempt could be sent the message', () => {
  it('frees the source Session, so asking again from it succeeds', async () => {
    const world = new World()
    world.ask.sources.set(ASK_SOURCE, askSource())
    world.refuseRestarts = true
    const result = await withGroupService(root, world, ({ sql, parts }) =>
      Effect.gen(function* () {
        yield* insertSession(sql, ASK_SOURCE)
        const first = yield* parts.service.askOtherModels(askCommand())
        const left = yield* sql<{ readonly n: number }>`
          SELECT COUNT(*) AS n FROM parallel_waggle_members WHERE session_id = ${ASK_SOURCE}`
        world.refuseRestarts = false
        const second = yield* parts.service.askOtherModels(askCommand({ idempotencyKey: 'ask-2' }))
        return { first, left, second }
      }),
    )
    expect(result.first).toMatchObject({ status: 'refused', code: 'model-unavailable' })
    expect(result.left).toEqual([{ n: 0 }])
    expect(result.second.status).toBe('applied')
  })
})

describe('the group an idempotency key already made', () => {
  it('is found while the group is active, and not once it ended or for an unknown key', async () => {
    const world = new World()
    const found = await withGroupService(root, world, ({ parts, sql }) =>
      Effect.gen(function* () {
        const command = createCommand()
        const created = yield* parts.service.createGroup(command)
        if (created.status !== 'applied' || created.group === null) throw new Error('no group')
        const active = yield* parts.service.groupForKey(command.idempotencyKey)
        const unknown = yield* parts.service.groupForKey('no-such-key')
        yield* sql`UPDATE parallel_waggle_groups SET status = 'archived'`
        const ended = yield* parts.service.groupForKey(command.idempotencyKey)
        return { id: created.group.id, active: active?.id, unknown, ended }
      }),
    )
    expect(found).toEqual({ id: found.id, active: found.id, unknown: null, ended: null })
  })
})

describe('a group started from a Session that is deleted afterwards', () => {
  it('still reads the diffs of the Attempts it forked, from the base commit the group kept', async () => {
    const world = new World()
    world.ask.sources.set(ASK_SOURCE, askSource())
    world.diffs.set('/worktrees/session-1', { additions: 4, deletions: 1, files: 2 })
    const group = await withGroupService(root, world, ({ sql, parts }) =>
      Effect.gen(function* () {
        yield* insertSession(sql, ASK_SOURCE)
        const asked = yield* parts.service.askOtherModels(askCommand())
        if (asked.status !== 'applied' || asked.group === null) throw new Error('no group')
        yield* sql`DELETE FROM sessions WHERE id = ${ASK_SOURCE}`
        return yield* parts.service.getGroup(asked.group.id)
      }),
    )
    expect(group?.baseCommit).toBe(ASK_CHECKPOINT)
    expect(group?.members.map((member) => member.sessionId)).toEqual(['session-1', 'session-2'])
    expect(group?.members[0]?.diff).toEqual({ additions: 4, deletions: 1, files: 2 })
  })
})
