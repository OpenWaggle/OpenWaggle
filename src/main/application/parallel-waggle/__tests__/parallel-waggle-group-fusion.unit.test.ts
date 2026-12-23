import { SupportedModelId } from '@shared/types/brand'
import type { ParallelWaggleGroupSummary } from '@shared/types/parallel-waggle'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import {
  BASE_COMMIT,
  createCommand,
  FUSION_MODEL,
  MODEL_A,
  memberIdAt,
  temporaryRoot,
  unknownMemberId,
  withGroupService,
  World,
} from './parallel-waggle.test-support'

const root = temporaryRoot()
const CHANGED = { additions: 4, deletions: 1, files: 2 }

type Parts = Parameters<Parameters<typeof withGroupService>[2]>[0]['parts']

function fuseWith<A>(
  world: World,
  command: Parameters<Parts['service']['createGroup']>[0],
  fuse: (input: { group: ParallelWaggleGroupSummary; parts: Parts }) => Effect.Effect<A>,
) {
  return withGroupService(root, world, ({ parts }) =>
    Effect.gen(function* () {
      const created = yield* parts.service.createGroup(command)
      if (created.status !== 'applied' || created.group === null) throw new Error('no group')
      return yield* fuse({ group: created.group, parts })
    }),
  )
}

const fusionCommand = (group: ParallelWaggleGroupSummary, count = 3, key = 'fuse-1') =>
  ({
    idempotencyKey: key,
    groupId: group.id,
    memberIds: group.members.slice(0, count).map((member) => member.id),
    model: SupportedModelId(FUSION_MODEL),
    thinkingLevel: 'high',
  }) as const

describe('Parallel Waggle Fusion (ADR 0100)', () => {
  it('synthesizes the replies in answers mode for Chats, in a Chat folder', async () => {
    const world = new World()
    world.replies.set('session-1', 'Answer one.')
    world.replies.set('session-2', 'Answer two.')
    const outcome = await fuseWith(
      world,
      createCommand({ projectPath: null }),
      ({ group, parts }) => parts.service.startFusion(fusionCommand(group, 2)),
    )
    if (outcome.status !== 'applied') throw new Error(outcome.message)
    const launch = world.launches.at(-1)
    expect(launch?.workspace).toEqual({ kind: 'chat-folder' })
    expect(launch?.model).toBe(FUSION_MODEL)
    expect(launch?.thinkingLevel).toBe('high')
    expect(launch?.prompt).toContain('Answer one.')
    expect(launch?.prompt).toContain('Answer two.')
    expect(world.snapshots).toEqual([])
    const members = outcome.group?.members ?? []
    expect(members[0]).toMatchObject({ role: 'fusion', fusion: { mode: 'answers' } })
  })

  it('uses answers mode for a shared folder and for Attempts that changed no files', async () => {
    const shared = new World()
    shared.diffs.set('/worktrees/session-1', CHANGED)
    await fuseWith(shared, createCommand({ workspace: 'shared-folder' }), ({ group, parts }) =>
      parts.service.startFusion(fusionCommand(group)),
    )
    expect(shared.launches.at(-1)?.workspace).toEqual({ kind: 'shared-folder' })

    const unchanged = new World()
    await fuseWith(unchanged, createCommand(), ({ group, parts }) =>
      parts.service.startFusion(fusionCommand(group)),
    )
    expect(unchanged.launches.at(-1)?.workspace).toEqual({ kind: 'shared-folder' })
    expect(unchanged.snapshots).toEqual([])
  })

  it('merges code in a fresh worktree at the base commit, with the diffs in the prompt when they fit', async () => {
    const world = new World()
    world.diffs.set('/worktrees/session-1', CHANGED)
    world.diffs.set('/worktrees/session-2', CHANGED)
    await fuseWith(world, createCommand(), ({ group, parts }) =>
      parts.service.startFusion(fusionCommand(group)),
    )
    expect(world.snapshots.map((snapshot) => snapshot.sessionId)).toEqual([
      'session-1',
      'session-2',
      'session-3',
    ])
    const launch = world.launches.at(-1)
    expect(launch?.workspace).toEqual({ kind: 'worktree', baseCommit: BASE_COMMIT })
    expect(launch?.prompt).toContain('+changed')
    expect(launch?.prompt).not.toContain('parallel-waggle-snapshot')
  })

  it('names the hidden refs and leaves the diffs out when they exceed 10% of the context window', async () => {
    const world = new World()
    world.contextWindow = 100
    world.diffText = `${'x'.repeat(500)}\n+changed\n`
    world.diffs.set('/worktrees/session-1', CHANGED)
    await fuseWith(world, createCommand(), ({ group, parts }) =>
      parts.service.startFusion(fusionCommand(group)),
    )
    const prompt = world.launches.at(-1)?.prompt ?? ''
    expect(prompt).toContain('refs/openwaggle/turn-checkpoints/session-1/parallel-waggle-snapshot')
    expect(prompt).toContain('git diff')
    expect(prompt).not.toContain('+changed')
  })

  it('refuses a selection that is not finished or not in the group, and a model it may not use', async () => {
    const world = new World()
    world.facts.set('session-2', { run: 'active', activeRunId: 'run-2' })
    const outcomes = await fuseWith(world, createCommand(), ({ group, parts }) =>
      Effect.gen(function* () {
        const [first, second] = group.members
        if (!first || !second) throw new Error('members')
        return [
          yield* parts.service.startFusion(fusionCommand(group, 3, 'a')),
          yield* parts.service.startFusion({
            ...fusionCommand(group, 2, 'b'),
            memberIds: [first.id, unknownMemberId],
          }),
          yield* parts.service.startFusion({
            ...fusionCommand(group, 1, 'c'),
            memberIds: [
              first.id,
              memberIdAt(
                group.members.map((member) => member.id),
                2,
              ),
            ],
            model: SupportedModelId('bedrock/claude'),
          }),
        ]
      }),
    )
    expect(outcomes).toMatchObject([
      { code: 'member-not-finished' },
      { code: 'invalid-selection' },
      { code: 'model-provider-restricted' },
    ])
    expect(world.launches).toHaveLength(3)
  })

  it('can fuse again with another selection and model, including an earlier Fusion', async () => {
    const world = new World()
    const result = await fuseWith(world, createCommand(), ({ group, parts }) =>
      Effect.gen(function* () {
        const first = yield* parts.service.startFusion(fusionCommand(group, 2, 'one'))
        if (first.status !== 'applied' || first.group === null) throw new Error('first')
        const fusion = first.group.members.find((member) => member.role === 'fusion')
        const attempt = first.group.members.find((member) => member.role === 'attempt')
        if (!fusion || !attempt) throw new Error('members')
        return yield* parts.service.startFusion({
          idempotencyKey: 'two',
          groupId: group.id,
          memberIds: [fusion.id, attempt.id],
          model: SupportedModelId(MODEL_A),
          thinkingLevel: 'low',
        })
      }),
    )
    if (result.status !== 'applied') throw new Error(result.message)
    const fusions = result.group?.members.filter((member) => member.role === 'fusion') ?? []
    expect(fusions.map((member) => member.index).toSorted((a, b) => a - b)).toEqual([0, 1])
    expect(fusions[0]?.index).toBe(1)
    expect(world.launches.at(-1)?.prompt).toContain('Fusion 1')
  })

  it('answers a replayed fusion command with the same Fusion', async () => {
    const world = new World()
    await fuseWith(world, createCommand(), ({ group, parts }) =>
      Effect.gen(function* () {
        yield* parts.service.startFusion(fusionCommand(group))
        yield* parts.service.startFusion(fusionCommand(group))
      }),
    )
    expect(world.launches).toHaveLength(4)
  })
})
