/**
 * Parallel Waggle's Host UI channels (ADR 0100, revision 39), driven through
 * `dispatchHostUiRequest` as GUI main sends them: arguments encoded into a JSON frame and decoded
 * again. Lineups and defaults run over real files; the group service is a fake that records the
 * command it received and refuses it.
 */
import '../../install-node-platform-services'
import fs from 'node:fs/promises'
import path from 'node:path'
import { toHostUiJsonValue } from '@shared/host-ui-json'
import { decodeUnknownOrThrow } from '@shared/schema'
import { hostUiV1RequestSchema } from '@shared/schemas/host-ui-protocol'
import { HOST_UI_REVISION_39_PARALLEL_WAGGLE_CHANNELS } from '@shared/types/host-ui-revision-39'
import { HOST_UI_REVISION_40_PARALLEL_WAGGLE_CHANNELS } from '@shared/types/host-ui-revision-40'
import { LOCAL_SESSION_PARALLEL_WAGGLE_REVISION } from '@shared/types/local-session-protocol-revisions'
import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it } from 'vitest'
import { SettingsParallelWaggleRepositoryLive } from '../../adapters/settings-parallel-waggle-repository'
import { ParallelWaggleService } from '../../ports/parallel-waggle-service'
import { temporaryTestDirectory } from '../../test-support/temporary-test-directory'
import { dispatchHostUiRequest } from '../host-ui-request-dispatcher'

type Channel =
  | (typeof HOST_UI_REVISION_39_PARALLEL_WAGGLE_CHANNELS)[number]
  | (typeof HOST_UI_REVISION_40_PARALLEL_WAGGLE_CHANNELS)[number]

const MODEL = 'anthropic/claude-sonnet-4-5'
const GROUP_REFUSAL = {
  status: 'refused',
  code: 'group-not-found',
  message: 'The group no longer exists.',
} as const
/** The commands the fake group service received, by operation. */
const received: { readonly operation: string; readonly command: unknown }[] = []
const refuseWith = (operation: string) => (command: unknown) =>
  Effect.sync(() => {
    received.push({ operation, command })
    return GROUP_REFUSAL
  })
const FakeParallelWaggleServiceLive = Layer.succeed(
  ParallelWaggleService,
  ParallelWaggleService.of({
    listGroups: () => Effect.succeed([]),
    listHeldSessions: () => Effect.succeed([]),
    getGroup: () => Effect.succeed(null),
    groupForKey: () => Effect.succeed(null),
    inspectGroup: () => Effect.succeed(null),
    readReplies: () => Effect.succeed([]),
    askOtherModels: refuseWith('ask-other-models'),
    createGroup: refuseWith('create-group'),
    addAttempt: refuseWith('add-attempt'),
    startFusion: refuseWith('start-fusion'),
    keep: refuseWith('keep'),
    archiveGroup: refuseWith('archive-group'),
    detachMember: refuseWith('detach-member'),
    renameGroup: refuseWith('rename-group'),
    retryAttempt: refuseWith('retry-attempt'),
  }),
)
const hostLayer = Layer.mergeAll(
  SettingsParallelWaggleRepositoryLive,
  FakeParallelWaggleServiceLive,
)

async function dispatch(channel: Channel, args: readonly unknown[]) {
  // The request as GUI main encodes it and the Host reads it back from the frame.
  const frameText = JSON.stringify({
    contractVersion: 1,
    requestId: `parallel-waggle-${channel}`,
    channel,
    args: args.map((argument) =>
      argument === undefined
        ? { kind: 'undefined' as const }
        : { kind: 'value' as const, value: toHostUiJsonValue(argument) },
    ),
  })
  const request = decodeUnknownOrThrow(hostUiV1RequestSchema, JSON.parse(frameText))
  const effect = dispatchHostUiRequest({
    caller: { callerId: 'gui:local-user' },
    negotiatedRevision: LOCAL_SESSION_PARALLEL_WAGGLE_REVISION,
    request,
  }).pipe(Effect.provide(hostLayer))
  // The dispatcher needs every Host service; these operations reach only the ones provided.
  const response = await Effect.runPromise(
    fromAny<Effect.Effect<Effect.Success<typeof effect>, unknown>, typeof effect>(effect),
  )
  if (response.contract !== 'host-ui-v1') throw new Error('Expected a Host UI response.')
  const { result } = response.response
  return result.kind === 'undefined' ? undefined : result.value
}

function savedId(saved: unknown) {
  const id: unknown = typeof saved === 'object' && saved !== null ? Reflect.get(saved, 'id') : null
  if (typeof id !== 'string') throw new Error('Expected a saved Lineup.')
  return id
}

const lineup = {
  name: 'Reviewers',
  models: [
    { model: MODEL, thinkingLevel: 'high', attempts: 2 },
    { model: 'openai/gpt-5.4', thinkingLevel: 'low', attempts: 1 },
  ],
}

const createCommand = {
  idempotencyKey: 'key-1',
  projectPath: null,
  prompt: { text: 'Compare these answers.', attachments: [] },
  models: lineup.models,
}

describe('Lineups and defaults through the Session Host', () => {
  it('saves, lists and deletes a Lineup in the Host user file', async () => {
    const saved = await dispatch('parallel-waggle:save-lineup', [lineup])
    expect(saved).toMatchObject({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      name: 'Reviewers',
    })

    await expect(dispatch('parallel-waggle:list-lineups', [])).resolves.toEqual([saved])
    await expect(dispatch('parallel-waggle:list-lineups', [null])).resolves.toEqual([saved])

    await dispatch('parallel-waggle:delete-lineup', [savedId(saved)])
    await expect(dispatch('parallel-waggle:list-lineups', [])).resolves.toEqual([])
  })

  it('keeps a project Lineup in the project and lists it with the user ones', async () => {
    const project = await temporaryTestDirectory('parallel-waggle-dispatch-')
    const mine = await dispatch('parallel-waggle:save-lineup', [lineup])
    const shared = await dispatch('parallel-waggle:save-lineup', [
      { ...lineup, name: 'Shared' },
      project,
    ])

    const file = JSON.parse(
      await fs.readFile(path.join(project, '.openwaggle', 'waggle.json'), 'utf8'),
    )
    expect(file.parallel.lineups).toEqual([shared])
    await expect(dispatch('parallel-waggle:list-lineups', [project])).resolves.toEqual([
      mine,
      shared,
    ])
    await dispatch('parallel-waggle:delete-lineup', [savedId(shared), project])
    await expect(dispatch('parallel-waggle:list-lineups', [project])).resolves.toEqual([mine])
    await dispatch('parallel-waggle:delete-lineup', [savedId(mine)])
  })

  it('refuses a project folder that is not there', async () => {
    const project = await temporaryTestDirectory('parallel-waggle-missing-')
    await expect(
      dispatch('parallel-waggle:save-lineup', [lineup, path.join(project, 'gone')]),
    ).rejects.toThrow()
    await expect(
      dispatch('parallel-waggle:save-lineup', [lineup, 'relative/path']),
    ).rejects.toThrow('Project path must be absolute.')
  })

  it.each([
    ['a Lineup with no models', { ...lineup, models: [] }],
    ['six Attempts of one model', { ...lineup, models: [{ ...lineup.models[0], attempts: 6 }] }],
    ['a blank name', { ...lineup, name: ' ' }],
    ['something that is not a Lineup', 'Reviewers'],
  ])('refuses %s before writing anything', async (_label, value) => {
    await expect(dispatch('parallel-waggle:save-lineup', [value])).rejects.toThrow()
    await expect(dispatch('parallel-waggle:list-lineups', [])).resolves.toEqual([])
  })

  it('reads the starting defaults and stores a change', async () => {
    await expect(dispatch('parallel-waggle:get-defaults', [])).resolves.toEqual({
      workspace: 'separate-worktrees',
      autoFuse: false,
      fusionModel: null,
      fusionThinkingLevel: 'medium',
    })
    const chosen = {
      workspace: 'shared-folder',
      autoFuse: true,
      fusionModel: MODEL,
      fusionThinkingLevel: 'high',
    }

    await expect(dispatch('parallel-waggle:set-defaults', [chosen])).resolves.toEqual(chosen)
    await expect(dispatch('parallel-waggle:get-defaults', [])).resolves.toEqual(chosen)
    await dispatch('parallel-waggle:set-defaults', [
      {
        workspace: 'separate-worktrees',
        autoFuse: false,
        fusionModel: null,
        fusionThinkingLevel: 'medium',
      },
    ])
  })

  it('refuses automatic Fusion without a Fusion model', async () => {
    await expect(
      dispatch('parallel-waggle:set-defaults', [
        {
          workspace: 'separate-worktrees',
          autoFuse: true,
          fusionModel: null,
          fusionThinkingLevel: 'medium',
        },
      ]),
    ).rejects.toThrow('Automatic Fusion needs a Fusion model.')
  })

  it.each([
    ['parallel-waggle:list-lineups', [null, null, null]],
    ['parallel-waggle:get-defaults', ['extra']],
    ['parallel-waggle:set-defaults', []],
    ['parallel-waggle:delete-lineup', []],
  ] as const)('refuses %s with the wrong number of arguments', async (channel, args) => {
    await expect(dispatch(channel, args)).rejects.toThrow('Expected')
  })
})

describe('Parallel Waggle groups through the Session Host', () => {
  it('has no group before the group service is implemented', async () => {
    await expect(dispatch('parallel-waggle:list-groups', [])).resolves.toEqual([])
    await expect(dispatch('parallel-waggle:get-group', ['group-1'])).resolves.toBeNull()
  })

  it.each([
    ['parallel-waggle:create-group', createCommand],
    [
      'parallel-waggle:add-attempt',
      { idempotencyKey: 'k', groupId: 'group-1', selection: lineup.models[0] },
    ],
    [
      'parallel-waggle:start-fusion',
      {
        idempotencyKey: 'k',
        groupId: 'group-1',
        memberIds: ['attempt-1', 'attempt-2'],
        model: MODEL,
        thinkingLevel: 'high',
      },
    ],
    [
      'parallel-waggle:keep',
      { groupId: 'group-1', memberId: 'attempt-1', removeOtherWorktrees: false },
    ],
    ['parallel-waggle:archive-group', { groupId: 'group-1' }],
    ['parallel-waggle:detach-member', { groupId: 'group-1', memberId: 'attempt-1' }],
    ['parallel-waggle:rename-group', { groupId: 'group-1', title: 'New name' }],
    ['parallel-waggle:retry-attempt', { sessionId: 'session-1' }],
  ] as const)('hands %s to the group service and answers its outcome', async (channel, command) => {
    received.length = 0
    await expect(dispatch(channel, [command])).resolves.toEqual(GROUP_REFUSAL)
    expect(received).toEqual([
      { operation: channel.replace('parallel-waggle:', ''), command: expect.objectContaining({}) },
    ])
  })

  it.each([
    ['parallel-waggle:create-group', { ...createCommand, models: [lineup.models[1]] }],
    ['parallel-waggle:create-group', { ...createCommand, idempotencyKey: undefined }],
    ['parallel-waggle:add-attempt', { groupId: 'group-1' }],
    [
      'parallel-waggle:start-fusion',
      { idempotencyKey: 'k', groupId: 'g', memberIds: ['a'], model: MODEL, thinkingLevel: 'low' },
    ],
    ['parallel-waggle:keep', { groupId: 'group-1', memberId: 'attempt-1' }],
    ['parallel-waggle:archive-group', {}],
    ['parallel-waggle:detach-member', 'attempt-1'],
    ['parallel-waggle:rename-group', { groupId: 'group-1', title: '   ' }],
    ['parallel-waggle:retry-attempt', { groupId: 'group-1' }],
  ] as const)('rejects a malformed command on %s', async (channel, command) => {
    await expect(dispatch(channel, [command])).rejects.toThrow()
  })

  it('rejects a group command with no command', async () => {
    await expect(dispatch('parallel-waggle:keep', [])).rejects.toThrow(
      'Expected 1 Host UI arguments.',
    )
  })
})

describe('Parallel Waggle channel inventory', () => {
  it('routes every declared channel to an operation that checks its arguments', async () => {
    for (const channel of [
      ...HOST_UI_REVISION_39_PARALLEL_WAGGLE_CHANNELS,
      ...HOST_UI_REVISION_40_PARALLEL_WAGGLE_CHANNELS,
    ]) {
      // Four arguments are too many for every channel, so each answers with its own refusal.
      const failure = await dispatch(channel, ['a', 'b', 'c', 'd']).then(
        () => '',
        (error: unknown) => (error instanceof Error ? error.message : String(error)),
      )
      expect([channel, failure]).toEqual([channel, expect.stringMatching(/^Expected \d/u)])
    }
  })
})
