import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { AskOtherModelsCommand } from '@shared/types/parallel-waggle'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import type { ParallelWaggleAskSource } from '../../../domain/parallel-waggle/parallel-waggle-ask-source'
import { insertSession } from '../../../services/__tests__/database-migrations.test-harness'
import {
  MODEL_A,
  MODEL_B,
  PROJECT,
  temporaryRoot,
  withGroupService,
  World,
} from './parallel-waggle.test-support'

const root = temporaryRoot()
const CHECKPOINT = 'c'.repeat(40)
const SOURCE = SessionId('source-1')

function source(overrides: Partial<ParallelWaggleAskSource> = {}) {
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
    checkpointCommit: CHECKPOINT,
    ...overrides,
  } satisfies ParallelWaggleAskSource
}

function command(overrides: Partial<AskOtherModelsCommand> = {}) {
  return {
    idempotencyKey: 'ask-1',
    sessionId: SOURCE,
    models: [{ model: SupportedModelId(MODEL_B), thinkingLevel: 'medium', attempts: 2 }],
    ...overrides,
  } satisfies AskOtherModelsCommand
}

function ask(world: World, ...commands: readonly AskOtherModelsCommand[]) {
  return withGroupService(root, world, ({ sql, parts }) =>
    Effect.gen(function* () {
      yield* insertSession(sql, SOURCE)
      const outcomes = []
      for (const next of commands) outcomes.push(yield* parts.service.askOtherModels(next))
      return outcomes
    }),
  )
}

function worldWith(sourceSession: ParallelWaggleAskSource) {
  const world = new World()
  world.ask.sources.set(sourceSession.sessionId, sourceSession)
  return world
}

describe('Parallel Waggle Ask other models (v1.1)', () => {
  it('joins the Session as an Attempt, forks each new one before the message, and sends it again', async () => {
    const world = worldWith(source())
    const [outcome] = await ask(world, command())
    if (outcome?.status !== 'applied') throw new Error(outcome?.message)
    expect(outcome.group?.members.map((member) => member.sessionId)).toEqual([
      SOURCE,
      'session-1',
      'session-2',
    ])
    expect(outcome.group?.members.map((member) => member.model)).toEqual([
      MODEL_A,
      MODEL_B,
      MODEL_B,
    ])
    expect(outcome.group?.title).toBe('Fix the login bug')
    expect(outcome.group?.baseCommit).toBe(CHECKPOINT)
    expect(
      world.ask.forks.map((fork) => [fork.sourceSessionId, fork.nodeId, fork.baseCommit]),
    ).toEqual([
      [SOURCE, 'node-2', CHECKPOINT],
      [SOURCE, 'node-2', CHECKPOINT],
    ])
    expect(new Set(world.ask.forks.map((fork) => fork.idempotencyKey)).size).toBe(2)
    expect(world.restarts.map((restart) => [restart.sessionId, restart.prompt])).toEqual([
      ['session-1', 'Fix the login bug'],
      ['session-2', 'Fix the login bug'],
    ])
    // The source keeps its own Run: only the forks are sent the message again.
    expect(world.restarts.some((restart) => restart.sessionId === SOURCE)).toBe(false)
  })

  it('starts from the project commit when the message has no checkpoint, and forks a Chat into a Chat folder', async () => {
    const project = worldWith(source({ checkpointCommit: null }))
    await ask(project, command())
    expect(project.ask.forks.every((fork) => fork.baseCommit === 'b'.repeat(40))).toBe(true)

    const chat = worldWith(
      source({ projectPath: null, workspace: 'chat-folder', checkpointCommit: null }),
    )
    const [outcome] = await ask(chat, command())
    if (outcome?.status !== 'applied') throw new Error(outcome?.message)
    expect(chat.ask.forks.every((fork) => fork.projectPath === null)).toBe(true)
    expect(outcome.group?.projectPath).toBeNull()
    expect(outcome.group?.members.map((member) => member.workspace)).toEqual([
      'chat-folder',
      'chat-folder',
      'chat-folder',
    ])
  })

  it('replays a command with the same key without forking again', async () => {
    const world = worldWith(source())
    const [first, second] = await ask(world, command(), command())
    expect(second).toEqual(first)
    expect(world.ask.forks).toHaveLength(2)
    expect(world.restarts).toHaveLength(2)
  })

  it.each([
    ['a Hive Worker', { worker: true }, 'source-not-eligible'],
    ['an archived Session', { archived: true }, 'source-not-eligible'],
    ['a Session with a Run in progress', { runActive: true }, 'source-not-eligible'],
    ['a Session with no message of the person', { message: null }, 'message-not-found'],
    ['a message that is not in the Session', { messageMissing: true }, 'message-not-found'],
    [
      'a message with files',
      { message: { nodeId: 'node-2', text: 'See this', hasAttachments: true } },
      'message-not-resendable',
    ],
    ['a Session with no model', { model: null }, 'source-not-eligible'],
  ] as const)('refuses %s before forking anything', async (_name, overrides, code) => {
    const world = worldWith(source(overrides))
    const [outcome] = await ask(world, command())
    expect(outcome).toMatchObject({ status: 'refused', code })
    expect(world.ask.forks).toEqual([])
    expect(world.restarts).toEqual([])
  })

  it('refuses a Session that is already in a group, and a count the group cannot hold', async () => {
    const world = worldWith(source())
    const [, second] = await ask(world, command(), command({ idempotencyKey: 'ask-2' }))
    expect(second).toMatchObject({ status: 'refused', code: 'source-not-eligible' })

    const crowded = worldWith(source())
    const [tooMany] = await ask(
      crowded,
      command({
        models: [
          { model: SupportedModelId(MODEL_B), thinkingLevel: 'low', attempts: 4 },
          { model: SupportedModelId(MODEL_B), thinkingLevel: 'low', attempts: 4 },
          { model: SupportedModelId(MODEL_B), thinkingLevel: 'low', attempts: 4 },
          { model: SupportedModelId(MODEL_B), thinkingLevel: 'low', attempts: 4 },
        ],
      }),
    )
    expect(tooMany).toMatchObject({ status: 'refused', code: 'invalid-attempt-count' })
  })

  it('refuses a restricted provider and a missing project', async () => {
    const restricted = worldWith(source())
    const [provider] = await ask(
      restricted,
      command({
        models: [{ model: SupportedModelId('bedrock/x'), thinkingLevel: 'low', attempts: 1 }],
      }),
    )
    expect(provider).toMatchObject({ status: 'refused', code: 'model-provider-restricted' })

    const missing = worldWith(source({ projectPath: '/elsewhere/app' }))
    const [project] = await ask(missing, command())
    expect(project).toMatchObject({ status: 'refused', code: 'project-unavailable' })
  })

  it('archives the forks it made when a later fork is refused, and leaves no group', async () => {
    const world = worldWith(source())
    world.ask.refuseForkAt = 2
    const [outcome] = await ask(world, command())
    expect(outcome).toMatchObject({ status: 'refused', code: 'workspace-unavailable' })
    expect(world.archived).toEqual(['session-1'])
    expect(world.restarts).toEqual([])
  })

  it('dissolves the group when no new Attempt could be sent the message', async () => {
    const world = worldWith(source())
    world.refuseRestarts = true
    const [outcome] = await ask(world, command())
    expect(outcome).toMatchObject({ status: 'refused', code: 'model-unavailable' })
  })
})
