import { ParallelWaggleGroupId, SessionId, SupportedModelId } from '@shared/types/brand'
import type {
  ParallelWaggleOperationCommand,
  ParallelWaggleRunCommand,
} from '@shared/types/parallel-waggle-operations'
import { fromAny } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'
import {
  Calls,
  GROUP_ID,
  lineup,
  MODEL_A,
  MODEL_B,
  runOperation,
  summary,
} from './parallel-waggle-operations.test-support'

const PROJECT = '/projects/app'
const MODELS = [
  { model: MODEL_A, attempts: 2 },
  { model: MODEL_B, thinkingLevel: 'high' },
] as const

function run(
  calls: Calls,
  extra: {
    readonly [Key in keyof ParallelWaggleRunCommand]?: ParallelWaggleRunCommand[Key] | undefined
  } = {},
  caller?: Parameters<typeof runOperation>[2],
) {
  // `extra` may set a field to undefined to take it out, which the schema's type does not allow.
  const command = fromAny<ParallelWaggleOperationCommand, unknown>({
    operation: 'run',
    prompt: 'Fix the bug',
    projectPath: PROJECT,
    models: MODELS,
    ...extra,
  })
  return runOperation(calls, command, caller)
}

describe('Parallel Waggle run: which models', () => {
  it('sends the message to the models it names, once at the default thinking level unless told', async () => {
    const calls = new Calls()
    const response = await run(calls)
    expect(calls.created).toMatchObject([
      {
        projectPath: PROJECT,
        prompt: { text: 'Fix the bug', attachments: [] },
        models: [
          { model: MODEL_A, thinkingLevel: 'medium', attempts: 2 },
          { model: MODEL_B, thinkingLevel: 'high', attempts: 1 },
        ],
      },
    ])
    expect(response.outcome).toMatchObject({
      effect: 'started',
      groupId: GROUP_ID,
      createdSessionIds: ['session-0', 'session-1'],
    })
  })

  it('takes the models of a lineup named by its name or its id', async () => {
    const calls = new Calls()
    calls.lineups = [lineup('Trio', 'lineup-1', [MODEL_B, MODEL_A]), lineup('Pair', 'lineup-2')]
    for (const reference of ['trio', 'lineup-1']) {
      calls.created = []
      const response = await run(calls, { models: undefined, lineup: reference })
      expect(response.outcome.effect).toBe('started')
      expect(calls.created).toMatchObject([{ models: [{ model: MODEL_B }, { model: MODEL_A }] }])
    }
  })

  it('refuses a lineup name that two lineups carry, and lists them', async () => {
    const calls = new Calls()
    calls.lineups = [lineup('Pair', 'lineup-1'), lineup('Pair', 'lineup-2')]
    const response = await run(calls, { models: undefined, lineup: 'Pair' })
    expect(response.outcome).toMatchObject({
      effect: 'rejected',
      code: 'lineup-ambiguous',
      kind: 'usage',
    })
    expect(response.outcome.effect === 'rejected' && response.outcome.message).toContain('lineup-1')
    expect(response.outcome.effect === 'rejected' && response.outcome.message).toContain('lineup-2')
    expect(calls.created).toEqual([])
  })

  it('refuses a lineup that does not exist', async () => {
    const calls = new Calls()
    const response = await run(calls, { models: undefined, lineup: 'Missing' })
    expect(response.outcome).toMatchObject({ code: 'lineup-not-found', kind: 'not_found' })
  })

  it('falls back to the default lineup of the project, and fails with a fixed sentence without one', async () => {
    const calls = new Calls()
    calls.defaultLineup = lineup('Default', 'lineup-3')
    const used = await run(calls, { models: undefined })
    expect(used.outcome.effect).toBe('started')
    expect(calls.created).toMatchObject([{ models: [{ model: MODEL_A }, { model: MODEL_B }] }])

    const bare = new Calls()
    const refused = await run(bare, { models: undefined })
    expect(refused.outcome).toEqual({
      effect: 'rejected',
      code: 'models-required',
      kind: 'usage',
      message: 'Name models with --models or --lineup, or set a default lineup',
    })
  })

  it('refuses models and a lineup together, a missing message and a missing project', async () => {
    const calls = new Calls()
    expect(await run(calls, { lineup: 'Pair' })).toMatchObject({
      outcome: { code: 'invalid-selection' },
    })
    expect(await run(calls, { prompt: '  ' })).toMatchObject({
      outcome: { code: 'prompt-required' },
    })
    expect(await run(calls, { projectPath: undefined })).toMatchObject({
      outcome: { code: 'project-required' },
    })
    expect(calls.created).toEqual([])
  })
})

describe('Parallel Waggle run --from-session', () => {
  const SOURCE = SessionId('session-0')

  it('asks the other models about a message of the Session, which joins as an Attempt', async () => {
    const calls = new Calls()
    calls.sessions.set(SOURCE, PROJECT)
    const response = await runOperation(calls, {
      operation: 'run',
      fromSession: SOURCE,
      messageNodeId: 'node-4',
      models: [{ model: MODEL_B }],
    })
    expect(calls.asked).toMatchObject([
      {
        sessionId: SOURCE,
        messageNodeId: 'node-4',
        models: [{ model: MODEL_B, thinkingLevel: 'medium', attempts: 1 }],
      },
    ])
    expect(calls.created).toEqual([])
    expect(response.outcome).toMatchObject({
      effect: 'started',
      joinedSessionId: SOURCE,
      createdSessionIds: ['session-1'],
    })
  })

  it('uses the default lineup of the Session’s project when no models are named', async () => {
    const calls = new Calls()
    calls.sessions.set(SOURCE, PROJECT)
    calls.defaultLineup = lineup('Default', 'lineup-3')
    await runOperation(calls, { operation: 'run', fromSession: SOURCE })
    expect(calls.asked).toMatchObject([{ models: [{ model: MODEL_A }, { model: MODEL_B }] }])
  })

  it('refuses a message, a project or the shared folder, which come from or cannot fit the Session', async () => {
    const calls = new Calls()
    calls.sessions.set(SOURCE, PROJECT)
    for (const extra of [
      { prompt: 'Again' },
      { projectPath: PROJECT },
      { workspace: 'shared-folder' },
    ] as const) {
      const response = await runOperation(calls, {
        operation: 'run',
        fromSession: SOURCE,
        models: [{ model: MODEL_B }],
        ...extra,
      })
      expect(response.outcome).toMatchObject({ effect: 'rejected', code: 'invalid-selection' })
    }
    expect(calls.asked).toEqual([])
  })
})

describe('Parallel Waggle wait and read', () => {
  it('returns every member’s reply and whether the group settled, without waiting, for read', async () => {
    const calls = new Calls()
    calls.inspections = [{ group: summary(['running', 'done']), settled: false }]
    const response = await runOperation(calls, { operation: 'read', groupId: GROUP_ID })
    expect(response.outcome).toMatchObject({
      effect: 'group',
      settled: false,
      timedOut: false,
      replies: [{ reply: 'Reply of session-0' }, { reply: 'Reply of session-1' }],
    })
    expect(calls.inspected).toBe(1)
  })

  it('returns as soon as the group settles', async () => {
    const calls = new Calls()
    calls.inspections = [
      { group: summary(['running', 'done']), settled: false },
      { group: summary(['done', 'done']), settled: true },
    ]
    const response = await runOperation(calls, {
      operation: 'wait',
      groupId: GROUP_ID,
      timeoutMs: 10_000,
    })
    expect(response.outcome).toMatchObject({ effect: 'group', settled: true, timedOut: false })
    expect(calls.inspected).toBe(2)
  })

  it('reports a timeout when the group is still running', async () => {
    const calls = new Calls()
    calls.inspections = [{ group: summary(['running', 'done']), settled: false }]
    const response = await runOperation(calls, {
      operation: 'wait',
      groupId: GROUP_ID,
      timeoutMs: 30,
    })
    expect(response.outcome).toMatchObject({ effect: 'group', settled: false, timedOut: true })
  })

  it('answers group-not-found for a group that is not active', async () => {
    const calls = new Calls()
    const response = await runOperation(calls, {
      operation: 'read',
      groupId: ParallelWaggleGroupId('missing'),
    })
    expect(response.outcome).toMatchObject({ code: 'group-not-found', kind: 'not_found' })
  })
})

describe('Parallel Waggle fuse, keep, list, archive, rename and retry', () => {
  it('fuses the finished Attempts on the model it names, else the group’s, else the default', async () => {
    const calls = new Calls()
    const named = await runOperation(calls, {
      operation: 'fuse',
      groupId: GROUP_ID,
      model: SupportedModelId('anthropic/claude-opus-5'),
    })
    expect(named.outcome).toMatchObject({ effect: 'changed', createdSessionIds: [] })
    expect(calls.fused).toMatchObject([
      {
        groupId: GROUP_ID,
        memberIds: ['member-0', 'member-1'],
        model: 'anthropic/claude-opus-5',
        thinkingLevel: 'medium',
      },
    ])

    const none = await runOperation(new Calls(), { operation: 'fuse', groupId: GROUP_ID })
    expect(none.outcome).toMatchObject({ code: 'fusion-model-required', kind: 'usage' })

    const fallback = new Calls()
    fallback.fusionModel = MODEL_A
    await runOperation(fallback, { operation: 'fuse', groupId: GROUP_ID })
    expect(fallback.fused).toMatchObject([{ model: MODEL_A }])
  })

  it('fuses only the Sessions it names, and refuses one that is not in the group', async () => {
    const calls = new Calls()
    const ok = await runOperation(calls, {
      operation: 'fuse',
      groupId: GROUP_ID,
      model: MODEL_A,
      sessionIds: [SessionId('session-1'), SessionId('session-0')],
    })
    expect(ok.outcome.effect).toBe('changed')
    expect(calls.fused).toMatchObject([{ memberIds: ['member-1', 'member-0'] }])
    const bad = await runOperation(calls, {
      operation: 'fuse',
      groupId: GROUP_ID,
      model: MODEL_A,
      sessionIds: [SessionId('session-1'), SessionId('elsewhere')],
    })
    expect(bad.outcome).toMatchObject({ code: 'invalid-selection' })
  })

  it('keeps the member whose Session it names', async () => {
    const calls = new Calls()
    const response = await runOperation(calls, {
      operation: 'keep',
      groupId: GROUP_ID,
      sessionId: SessionId('session-1'),
      removeOtherWorktrees: true,
    })
    expect(calls.kept).toEqual([
      { groupId: GROUP_ID, memberId: 'member-1', removeOtherWorktrees: true },
    ])
    expect(response.outcome).toMatchObject({ effect: 'kept', keptSessionId: 'session-0' })
    const missing = await runOperation(calls, {
      operation: 'keep',
      groupId: GROUP_ID,
      sessionId: SessionId('elsewhere'),
    })
    expect(missing.outcome).toMatchObject({ code: 'member-not-found' })
  })

  it('lists, archives, renames and retries through the group commands', async () => {
    const calls = new Calls()
    expect((await runOperation(calls, { operation: 'list' })).outcome).toMatchObject({
      effect: 'listed',
      groups: [{ id: GROUP_ID }],
    })
    await runOperation(calls, { operation: 'archive', groupId: GROUP_ID })
    await runOperation(calls, { operation: 'rename', groupId: GROUP_ID, title: 'Compare' })
    await runOperation(calls, { operation: 'retry', sessionId: SessionId('session-1') })
    expect(calls.archived).toEqual([{ groupId: GROUP_ID }])
    expect(calls.renamed).toEqual([{ groupId: GROUP_ID, title: 'Compare' }])
    expect(calls.retried).toEqual([{ sessionId: 'session-1' }])
  })
})
