/**
 * The Authorization ceiling of the caller a group runs for reaches every Session the Host makes or
 * messages for it (ADR 0105): the launches of a create, the forks and message of Ask other models,
 * a launch the sweep repeats, the automatic Fusion, a Fusion and a retry another caller asks for.
 */
import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { AskOtherModelsCommand } from '@shared/types/parallel-waggle'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import type { ParallelWaggleAskSource } from '../../../domain/parallel-waggle/parallel-waggle-ask-source'
import { insertSession } from '../../../services/__tests__/database-migrations.test-harness'
import {
  createCommand,
  FUSION_MODEL,
  MODEL_A,
  MODEL_B,
  PROJECT,
  temporaryRoot,
  withGroupService,
  World,
} from './parallel-waggle.test-support'

const root = temporaryRoot()
const ASK = { authorizationCeiling: 'ask-for-approval' } as const
const SOURCE = SessionId('source-1')

const AUTO = {
  autoFuse: true,
  fusionModel: SupportedModelId(FUSION_MODEL),
  fusionThinkingLevel: 'high',
} as const

function source() {
  return {
    sessionId: SOURCE,
    title: 'Fix the bug',
    projectPath: PROJECT,
    workspace: 'worktree',
    model: SupportedModelId(MODEL_A),
    thinkingLevel: 'high',
    archived: false,
    worker: false,
    runActive: false,
    message: { nodeId: 'node-2', text: 'Fix the login bug', hasAttachments: false },
    messageMissing: false,
    checkpointCommit: 'c'.repeat(40),
  } satisfies ParallelWaggleAskSource
}

const askCommand = {
  idempotencyKey: 'ask-1',
  sessionId: SOURCE,
  models: [{ model: SupportedModelId(MODEL_B), thinkingLevel: 'medium', attempts: 2 }],
} satisfies AskOtherModelsCommand

describe('Parallel Waggle groups held to their caller’s Authorization ceiling', () => {
  it('launches every Attempt of a group an ask-for-approval caller started under that ceiling', async () => {
    const world = new World()
    await withGroupService(root, world, ({ parts }) =>
      parts.service.createGroup(createCommand(), ASK),
    )
    expect(world.launches).toHaveLength(3)
    expect(world.launches.map((launch) => launch.authorizationCeiling)).toEqual([
      'ask-for-approval',
      'ask-for-approval',
      'ask-for-approval',
    ])
  })

  it('holds a launch the sweep repeats, and the automatic Fusion, to the group’s ceiling', async () => {
    const world = new World()
    world.failLaunches = 1
    await withGroupService(root, world, ({ parts }) =>
      Effect.gen(function* () {
        yield* parts.service.createGroup(createCommand({ fusion: AUTO }), ASK)
        // The sweep has no caller: the third Attempt and then the Fusion read the group's own.
        yield* parts.maintenance.sweep()
        yield* parts.maintenance.sweep()
      }),
    )
    expect(world.launches).toHaveLength(4)
    expect(world.launches.at(-1)?.model).toBe(FUSION_MODEL)
    expect(new Set(world.launches.map((launch) => launch.authorizationCeiling))).toEqual(
      new Set(['ask-for-approval']),
    )
  })

  it('holds nothing back for a group the person started', async () => {
    const world = new World()
    await withGroupService(root, world, ({ parts }) => parts.service.createGroup(createCommand()))
    expect(world.launches.map((launch) => launch.authorizationCeiling)).toEqual([null, null, null])
  })

  it('holds the forks and the message of Ask other models to the caller’s ceiling', async () => {
    const world = new World()
    world.ask.sources.set(SOURCE, source())
    await withGroupService(root, world, ({ sql, parts }) =>
      Effect.gen(function* () {
        yield* insertSession(sql, SOURCE)
        const outcome = yield* parts.service.askOtherModels(askCommand, ASK)
        expect(outcome.status).toBe('applied')
      }),
    )
    expect(world.ask.forks.map((fork) => fork.authorizationCeiling)).toEqual([
      'ask-for-approval',
      'ask-for-approval',
    ])
    expect(world.restartInputs.map((restart) => restart.authorizationCeiling)).toEqual([
      'ask-for-approval',
      'ask-for-approval',
    ])
  })

  it('narrows a person’s group for good when an ask-for-approval caller fuses or retries in it', async () => {
    const world = new World()
    await withGroupService(root, world, ({ parts, sql }) =>
      Effect.gen(function* () {
        const created = yield* parts.service.createGroup(createCommand())
        if (created.status !== 'applied' || created.group === null) throw new Error('no group')
        const { group } = created
        const fused = yield* parts.service.startFusion(
          {
            idempotencyKey: 'fuse-1',
            groupId: group.id,
            memberIds: group.members.slice(0, 2).map((member) => member.id),
            model: SupportedModelId(FUSION_MODEL),
            thinkingLevel: 'high',
          },
          ASK,
        )
        expect(fused.status).toBe('applied')
        // The person's own retry afterwards still starts under the narrowed group.
        world.facts.set('session-1', { run: 'failed', hasMessages: false })
        yield* parts.service.retryAttempt({ sessionId: SessionId('session-1') })
        const rows = yield* sql<{ readonly authorization_ceiling: string | null }>`
          SELECT authorization_ceiling FROM parallel_waggle_groups`
        expect(rows).toEqual([{ authorization_ceiling: 'ask-for-approval' }])
      }),
    )
    expect(world.launches.slice(0, 3).map((launch) => launch.authorizationCeiling)).toEqual([
      null,
      null,
      null,
    ])
    expect(world.launches.at(-1)).toMatchObject({
      model: FUSION_MODEL,
      authorizationCeiling: 'ask-for-approval',
    })
    expect(world.restartInputs.map((restart) => restart.authorizationCeiling)).toEqual([
      'ask-for-approval',
    ])
  })

  it('holds a retry by an ask-for-approval caller to that ceiling', async () => {
    const world = new World()
    await withGroupService(root, world, ({ parts }) =>
      Effect.gen(function* () {
        yield* parts.service.createGroup(createCommand())
        world.facts.set('session-1', { run: 'failed', hasMessages: false })
        yield* parts.service.retryAttempt({ sessionId: SessionId('session-1') }, ASK)
      }),
    )
    expect(world.restartInputs.map((restart) => restart.authorizationCeiling)).toEqual([
      'ask-for-approval',
    ])
  })
})
