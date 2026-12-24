/**
 * Ask other models and the default Lineup through the Host UI channels (Parallel Waggle v1.1,
 * revision 40), driven through `dispatchHostUiRequest` as GUI main sends them. The default Lineup
 * runs over real files in both scopes; the group service is a fake that records the command.
 */
import '../../install-node-platform-services'
import fs from 'node:fs/promises'
import path from 'node:path'
import { toHostUiJsonValue } from '@shared/host-ui-json'
import { decodeUnknownOrThrow } from '@shared/schema'
import { hostUiV1RequestSchema } from '@shared/schemas/host-ui-protocol'
import { SessionId } from '@shared/types/brand'
import type { HOST_UI_REVISION_39_PARALLEL_WAGGLE_CHANNELS } from '@shared/types/host-ui-revision-39'
import { HOST_UI_REVISION_40_PARALLEL_WAGGLE_CHANNELS } from '@shared/types/host-ui-revision-40'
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
const OUTCOME = {
  status: 'refused',
  code: 'source-not-eligible',
  message:
    'That Session was in a Parallel Waggle, and stays in its history. Fork it to ask other models.',
} as const
/** The commands the fake group service received, and whether it got a caller to hold them to. */
const received: { readonly command: unknown; readonly caller: unknown }[] = []
/** The Sessions the fake group service says a member row holds. */
let held: readonly string[] = []
const FakeParallelWaggleServiceLive = Layer.succeed(
  ParallelWaggleService,
  ParallelWaggleService.of({
    listGroups: () => Effect.succeed([]),
    listHeldSessions: () => Effect.succeed(held.map((id) => SessionId(id))),
    getGroup: () => Effect.succeed(null),
    groupForKey: () => Effect.succeed(null),
    inspectGroup: () => Effect.succeed(null),
    readReplies: () => Effect.succeed([]),
    askOtherModels: (command, caller) =>
      Effect.sync(() => {
        received.push({ command, caller })
        return OUTCOME
      }),
    createGroup: () => Effect.die(new Error('unused')),
    addAttempt: () => Effect.die(new Error('unused')),
    startFusion: () => Effect.die(new Error('unused')),
    keep: () => Effect.die(new Error('unused')),
    archiveGroup: () => Effect.die(new Error('unused')),
    detachMember: () => Effect.die(new Error('unused')),
    renameGroup: () => Effect.die(new Error('unused')),
    retryAttempt: () => Effect.die(new Error('unused')),
  }),
)
const hostLayer = Layer.mergeAll(
  SettingsParallelWaggleRepositoryLive,
  FakeParallelWaggleServiceLive,
)

async function dispatch(channel: Channel, args: readonly unknown[], callerId = 'gui:local-user') {
  const frameText = JSON.stringify({
    contractVersion: 1,
    requestId: `ask-${channel}`,
    channel,
    args: args.map((argument) =>
      argument === undefined
        ? { kind: 'undefined' as const }
        : { kind: 'value' as const, value: toHostUiJsonValue(argument) },
    ),
  })
  const request = decodeUnknownOrThrow(hostUiV1RequestSchema, JSON.parse(frameText))
  const effect = dispatchHostUiRequest({
    caller: { callerId },
    negotiatedRevision: 40,
    request,
  }).pipe(Effect.provide(hostLayer))
  const response = await Effect.runPromise(
    fromAny<Effect.Effect<Effect.Success<typeof effect>, unknown>, typeof effect>(effect),
  )
  if (response.contract !== 'host-ui-v1') throw new Error('Expected a Host UI response.')
  const { result } = response.response
  return result.kind === 'undefined' ? undefined : result.value
}

const lineup = {
  name: 'Reviewers',
  models: [
    { model: MODEL, thinkingLevel: 'high', attempts: 2 },
    { model: 'openai/gpt-5.4', thinkingLevel: 'low', attempts: 1 },
  ],
}

function savedId(saved: unknown) {
  const id: unknown = typeof saved === 'object' && saved !== null ? Reflect.get(saved, 'id') : null
  if (typeof id !== 'string') throw new Error('Expected a saved Lineup.')
  return id
}

const askCommand = {
  idempotencyKey: 'ask-1',
  sessionId: 'session-1',
  messageNodeId: 'node-1',
  models: [{ model: 'openai/gpt-5.4', thinkingLevel: 'low', attempts: 1 }],
}

describe('Ask other models through the Session Host', () => {
  it('hands the command to the group service as the person, with nothing to hold it to', async () => {
    received.length = 0
    await expect(dispatch('parallel-waggle:ask-other-models', [askCommand])).resolves.toEqual(
      OUTCOME,
    )
    expect(received).toEqual([{ command: expect.objectContaining(askCommand), caller: undefined }])
  })

  it('lists the Sessions a member row holds, for the window to hide the action on', async () => {
    held = ['session-kept', 'session-attempt']

    await expect(dispatch('parallel-waggle:list-held-sessions', [])).resolves.toEqual([
      'session-kept',
      'session-attempt',
    ])
    held = []
    await expect(dispatch('parallel-waggle:list-held-sessions', [])).resolves.toEqual([])
  })

  it.each([
    ['a local-machine caller', 'local-user:machine'],
    ['a profile client', 'cli:external'],
    ['an agent', 'agent:session-1'],
  ])('is for the desktop app alone: refuses %s', async (_label, callerId) => {
    received.length = 0
    for (const channel of HOST_UI_REVISION_40_PARALLEL_WAGGLE_CHANNELS) {
      await expect(
        dispatch(
          channel,
          channel === 'parallel-waggle:ask-other-models' ? [askCommand] : [],
          callerId,
        ),
      ).rejects.toThrow('only available to the local OpenWaggle GUI')
    }
    expect(received).toEqual([])
  })

  it.each([
    ['no command', []],
    ['no models', [{ ...askCommand, models: [] }]],
    ['no Session', [{ ...askCommand, sessionId: undefined }]],
    [
      'five Attempts of one model',
      [{ ...askCommand, models: [{ ...askCommand.models[0], attempts: 5 }] }],
    ],
    ['a message that is not an id', [{ ...askCommand, messageNodeId: 7 }]],
  ])('refuses %s before it reaches the service', async (_label, args) => {
    received.length = 0
    await expect(dispatch('parallel-waggle:ask-other-models', args)).rejects.toThrow()
    expect(received).toEqual([])
  })
})

describe('The default Lineup through the Session Host', () => {
  it('has none to start with, in either scope', async () => {
    const project = await temporaryTestDirectory('default-lineup-none-')
    const none = { effective: null, ownId: null, projectId: null }
    await expect(dispatch('parallel-waggle:get-default-lineups', [])).resolves.toEqual(none)
    await expect(dispatch('parallel-waggle:get-default-lineups', [project])).resolves.toEqual(none)
  })

  it('marks the person’s own default, and clears it', async () => {
    const mine = await dispatch('parallel-waggle:save-lineup', [lineup])
    const id = savedId(mine)

    await dispatch('parallel-waggle:set-default-lineup', [id])
    await expect(dispatch('parallel-waggle:get-default-lineups', [])).resolves.toEqual({
      effective: mine,
      ownId: id,
      projectId: null,
    })

    await dispatch('parallel-waggle:set-default-lineup', [null])
    await expect(dispatch('parallel-waggle:get-default-lineups', [])).resolves.toEqual({
      effective: null,
      ownId: null,
      projectId: null,
    })
    await dispatch('parallel-waggle:delete-lineup', [id])
  })

  it('lets the project’s default win inside the project, and only there', async () => {
    const project = await temporaryTestDirectory('default-lineup-project-')
    const mine = await dispatch('parallel-waggle:save-lineup', [lineup])
    const shared = await dispatch('parallel-waggle:save-lineup', [
      { ...lineup, name: 'Shared' },
      project,
    ])
    await dispatch('parallel-waggle:set-default-lineup', [savedId(mine)])
    await dispatch('parallel-waggle:set-default-lineup', [savedId(shared), project])

    await expect(dispatch('parallel-waggle:get-default-lineups', [project])).resolves.toEqual({
      effective: shared,
      ownId: savedId(mine),
      projectId: savedId(shared),
    })
    await expect(dispatch('parallel-waggle:get-default-lineups', [])).resolves.toEqual({
      effective: mine,
      ownId: savedId(mine),
      projectId: null,
    })
    const file = JSON.parse(
      await fs.readFile(path.join(project, '.openwaggle', 'waggle.json'), 'utf8'),
    )
    expect(file.parallel.defaultLineup).toBe(savedId(shared))

    // Clearing the project's choice hands the project back to the person's.
    await dispatch('parallel-waggle:set-default-lineup', [null, project])
    await expect(dispatch('parallel-waggle:get-default-lineups', [project])).resolves.toEqual({
      effective: mine,
      ownId: savedId(mine),
      projectId: null,
    })
    await dispatch('parallel-waggle:set-default-lineup', [null])
    await dispatch('parallel-waggle:delete-lineup', [savedId(mine)])
  })

  it('refuses a Lineup the scope cannot list, and a folder that is not there', async () => {
    const project = await temporaryTestDirectory('default-lineup-refused-')
    const shared = await dispatch('parallel-waggle:save-lineup', [lineup, project])
    // A project Lineup is not in the person's own scope.
    await expect(dispatch('parallel-waggle:set-default-lineup', [savedId(shared)])).rejects.toThrow(
      'Choose a saved Lineup of this scope for the default.',
    )
    // And a Lineup of the person's own is not one the project's shared file may name.
    const mine = await dispatch('parallel-waggle:save-lineup', [lineup])
    await expect(
      dispatch('parallel-waggle:set-default-lineup', [savedId(mine), project]),
    ).rejects.toThrow('Choose a saved Lineup of this scope for the default.')
    await dispatch('parallel-waggle:delete-lineup', [savedId(mine)])
    await expect(
      dispatch('parallel-waggle:set-default-lineup', [savedId(shared), path.join(project, 'gone')]),
    ).rejects.toThrow()
    await expect(dispatch('parallel-waggle:set-default-lineup', [7])).rejects.toThrow()
  })

  it.each([
    ['parallel-waggle:get-default-lineups', [null, null]],
    ['parallel-waggle:list-held-sessions', [null]],
    ['parallel-waggle:set-default-lineup', []],
    ['parallel-waggle:set-default-lineup', [null, null, null]],
  ] as const)('refuses %s with the wrong number of arguments', async (channel, args) => {
    await expect(dispatch(channel, args)).rejects.toThrow('Expected')
  })
})
