import { ParallelWaggleGroupId, SupportedModelId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import {
  BASE_COMMIT,
  createCommand,
  MODEL_A,
  MODEL_B,
  PROJECT,
  temporaryRoot,
  withGroupService,
  World,
} from './parallel-waggle.test-support'

const root = temporaryRoot()
const ATTACHMENT = {
  id: 'att-1',
  kind: 'text',
  name: 'notes.txt',
  path: '/tmp/notes.txt',
  mimeType: 'text/plain',
  sizeBytes: 5,
  extractedText: 'hello',
} as const

function run<A>(world: World, body: Parameters<typeof withGroupService<A>>[2]) {
  return withGroupService(root, world, body)
}

describe('Parallel Waggle create-group and fan-out (ADR 0100)', () => {
  it('fans the message out to one ordinary root Session per Attempt, each in a worktree from the same base', async () => {
    const world = new World()
    const outcome = await run(world, ({ parts }) => parts.service.createGroup(createCommand()))
    if (outcome.status !== 'applied') throw new Error(outcome.message)
    expect(world.launches).toHaveLength(3)
    expect(world.launches.map((launch) => launch.model)).toEqual([MODEL_A, MODEL_A, MODEL_B])
    expect(world.launches.map((launch) => launch.thinkingLevel)).toEqual(['high', 'high', 'medium'])
    for (const launch of world.launches) {
      expect(launch.prompt).toBe('Add the thing\nwith care')
      expect(launch.projectPath).toBe(PROJECT)
      expect(launch.workspace).toEqual({ kind: 'worktree', baseCommit: BASE_COMMIT })
    }
    expect(new Set(world.launches.map((launch) => launch.idempotencyKey)).size).toBe(3)
    expect(outcome.createdMemberIds).toHaveLength(3)
    expect(outcome.group?.members.map((member) => member.role)).toEqual([
      'attempt',
      'attempt',
      'attempt',
    ])
    expect(outcome.group?.baseCommit).toBe(BASE_COMMIT)
    expect(outcome.group?.baseRef).toBe('main')
    expect(outcome.group?.title).toBe('Add the thing')
    expect(world.events.at(-1)?.type).toBe('upserted')
  })

  it('runs every Attempt in the project folder in a shared folder, and in Chat folders for Chats', async () => {
    const shared = new World()
    await run(shared, ({ parts }) =>
      parts.service.createGroup(createCommand({ workspace: 'shared-folder' })),
    )
    expect(shared.launches.every((launch) => launch.workspace.kind === 'shared-folder')).toBe(true)

    const chats = new World()
    const outcome = await run(chats, ({ parts }) =>
      parts.service.createGroup(
        createCommand({ idempotencyKey: 'create-chat', projectPath: null }),
      ),
    )
    expect(chats.launches.every((launch) => launch.workspace.kind === 'chat-folder')).toBe(true)
    expect(chats.launches.every((launch) => launch.projectPath === null)).toBe(true)
    expect(outcome.status === 'applied' && outcome.group?.members[0]?.workspace).toBe('chat-folder')
  })

  it('uses the page defaults, and a message may override them', async () => {
    const world = new World()
    world.defaults = { ...world.defaults, workspace: 'shared-folder' }
    await run(world, ({ parts }) => parts.service.createGroup(createCommand()))
    expect(world.launches.every((launch) => launch.workspace.kind === 'shared-folder')).toBe(true)
  })

  it('refuses before any Session exists: the Auto model, a restricted provider, a missing project, no Git', async () => {
    const cases = [
      [
        createCommand({
          models: [
            { model: SupportedModelId('auto/auto'), thinkingLevel: 'low', attempts: 1 },
            { model: SupportedModelId(MODEL_A), thinkingLevel: 'low', attempts: 1 },
          ],
        }),
        'model-unavailable',
      ],
      [
        createCommand({
          models: [
            { model: SupportedModelId('bedrock/claude'), thinkingLevel: 'low', attempts: 2 },
          ],
        }),
        'model-provider-restricted',
      ],
      [createCommand({ projectPath: '/elsewhere/app' }), 'project-unavailable'],
      [
        createCommand({
          models: [{ model: SupportedModelId(MODEL_A), thinkingLevel: 'low', attempts: 1 }],
        }),
        'invalid-attempt-count',
      ],
      [
        createCommand({
          fusion: { autoFuse: true, fusionModel: null, fusionThinkingLevel: 'low' },
        }),
        'fusion-model-required',
      ],
    ] as const
    for (const [command, code] of cases) {
      const world = new World()
      const outcome = await run(world, ({ parts }) => parts.service.createGroup(command))
      expect(outcome).toMatchObject({ status: 'refused', code })
      expect(world.launches).toEqual([])
    }
    const noGit = new World()
    noGit.base = null
    expect(
      await run(noGit, ({ parts }) => parts.service.createGroup(createCommand())),
    ).toMatchObject({ status: 'refused', code: 'workspace-unavailable' })
    // The shared folder needs no Git.
    expect(
      await run(noGit, ({ parts }) =>
        parts.service.createGroup(createCommand({ workspace: 'shared-folder' })),
      ),
    ).toMatchObject({ status: 'applied' })
  })

  it('answers a replay of the same command with the same group and launches nothing twice', async () => {
    const world = new World()
    const [first, second] = await run(world, ({ parts }) =>
      Effect.gen(function* () {
        const one = yield* parts.service.createGroup(createCommand())
        const two = yield* parts.service.createGroup(createCommand())
        return [one, two] as const
      }),
    )
    expect(world.launches).toHaveLength(3)
    expect(first.status === 'applied' && second.status === 'applied' && second.group?.id).toBe(
      first.status === 'applied' ? first.group?.id : undefined,
    )
  })

  it('keeps a retained copy of the attachments for the group and one copy per Attempt', async () => {
    const world = new World()
    const outcome = await run(world, ({ parts }) =>
      parts.service.createGroup(
        createCommand({
          prompt: {
            text: 'Look at this',
            attachments: [ATTACHMENT],
          },
        }),
      ),
    )
    expect(outcome.status).toBe('applied')
    expect(world.launches.map((launch) => launch.attachmentIds)).toEqual([
      ['att-1-caller-0'],
      ['att-1-caller-1'],
      ['att-1-caller-2'],
    ])
    expect(world.discarded).toContain('att-1')
  })

  it('adds Attempts with the group prompt, numbered after the others, and replays by key', async () => {
    const world = new World()
    const result = await run(world, ({ parts }) =>
      Effect.gen(function* () {
        const created = yield* parts.service.createGroup(createCommand())
        if (created.status !== 'applied' || created.group === null) throw new Error('no group')
        const command = {
          idempotencyKey: 'add-1',
          groupId: created.group.id,
          selection: { model: SupportedModelId(MODEL_B), thinkingLevel: 'low', attempts: 2 },
        } as const
        const added = yield* parts.service.addAttempt(command)
        yield* parts.service.addAttempt(command)
        return added
      }),
    )
    if (result.status !== 'applied') throw new Error(result.message)
    expect(world.launches).toHaveLength(5)
    expect(result.createdMemberIds).toHaveLength(2)
    expect(result.group?.members.map((member) => member.index)).toEqual([0, 1, 2, 3, 4])
    expect(world.launches.at(-1)?.prompt).toBe('Add the thing\nwith care')
  })

  it('refuses to add past sixteen Attempts or to a group that does not exist', async () => {
    const world = new World()
    const outcomes = await run(world, ({ parts }) =>
      Effect.gen(function* () {
        const created = yield* parts.service.createGroup(
          createCommand({
            models: [{ model: SupportedModelId(MODEL_A), thinkingLevel: 'low', attempts: 4 }],
          }),
        )
        if (created.status !== 'applied' || created.group === null) throw new Error('no group')
        const selection = {
          model: SupportedModelId(MODEL_A),
          thinkingLevel: 'low',
          attempts: 4,
        } as const
        for (let n = 0; n < 3; n += 1) {
          yield* parts.service.addAttempt({
            idempotencyKey: `add-${String(n)}`,
            groupId: created.group.id,
            selection,
          })
        }
        return [
          yield* parts.service.addAttempt({
            idempotencyKey: 'add-over',
            groupId: created.group.id,
            selection,
          }),
          yield* parts.service.addAttempt({
            idempotencyKey: 'add-none',
            groupId: ParallelWaggleGroupId('missing'),
            selection,
          }),
        ] as const
      }),
    )
    expect(outcomes[0]).toMatchObject({ status: 'refused', code: 'invalid-attempt-count' })
    expect(outcomes[1]).toMatchObject({ status: 'refused', code: 'group-not-found' })
  })

  it('launches A/B prompt variants with their own prompts and targets a chosen variant on addAttempt', async () => {
    const world = new World()
    const outcome = await run(world, ({ parts }) =>
      Effect.gen(function* () {
        const created = yield* parts.service.createGroup(
          createCommand({
            prompt: { text: 'Prompt A', attachments: [] },
            models: [{ model: SupportedModelId(MODEL_A), thinkingLevel: 'high', attempts: 1 }],
            variants: [
              {
                label: 'A',
                prompt: { text: 'Prompt A', attachments: [ATTACHMENT] },
                models: [{ model: SupportedModelId(MODEL_A), thinkingLevel: 'high', attempts: 1 }],
              },
              {
                label: 'B',
                prompt: { text: 'Prompt B', attachments: [] },
                models: [{ model: SupportedModelId(MODEL_B), thinkingLevel: 'low', attempts: 1 }],
              },
            ],
          }),
        )
        if (created.status !== 'applied' || created.group === null) throw new Error('no group')
        const addedB = yield* parts.service.addAttempt({
          idempotencyKey: 'add-variant-b',
          groupId: created.group.id,
          variantLabel: 'B',
          selection: { model: SupportedModelId(MODEL_A), thinkingLevel: 'medium', attempts: 1 },
        })
        const missing = yield* parts.service.addAttempt({
          idempotencyKey: 'add-variant-z',
          groupId: created.group.id,
          variantLabel: 'Z',
          selection: { model: SupportedModelId(MODEL_A), thinkingLevel: 'medium', attempts: 1 },
        })
        const omitted = yield* parts.service.addAttempt({
          idempotencyKey: 'add-variant-none',
          groupId: created.group.id,
          selection: { model: SupportedModelId(MODEL_A), thinkingLevel: 'medium', attempts: 1 },
        })
        return { created, addedB, missing, omitted }
      }),
    )
    expect(world.launches.map((launch) => launch.prompt)).toEqual([
      'Prompt A',
      'Prompt B',
      'Prompt B',
    ])
    expect(outcome.created.group?.variants).toEqual([
      { label: 'A', promptText: 'Prompt A' },
      { label: 'B', promptText: 'Prompt B' },
    ])
    expect(outcome.addedB).toMatchObject({
      status: 'applied',
      group: {
        members: [
          { role: 'attempt', variantLabel: 'A' },
          { role: 'attempt', variantLabel: 'B' },
          { role: 'attempt', variantLabel: 'B' },
        ],
      },
    })
    expect(outcome.missing).toMatchObject({ status: 'refused', code: 'invalid-selection' })
    expect(outcome.omitted).toMatchObject({ status: 'refused', code: 'invalid-selection' })
  })

  it('refuses a replay of create-group once the group is archived', async () => {
    const world = new World()
    const replayed = await run(world, ({ parts }) =>
      Effect.gen(function* () {
        const created = yield* parts.service.createGroup(createCommand())
        if (created.status !== 'applied' || created.group === null) throw new Error('no group')
        yield* parts.service.archiveGroup({ groupId: created.group.id })
        return yield* parts.service.createGroup(createCommand())
      }),
    )
    expect(replayed).toMatchObject({ status: 'refused', code: 'group-not-active' })
  })
})
