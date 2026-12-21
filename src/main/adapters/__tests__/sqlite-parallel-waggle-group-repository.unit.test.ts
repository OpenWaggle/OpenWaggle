import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  ParallelWaggleGroupId,
  ParallelWaggleMemberId,
  SessionId,
  SupportedModelId,
} from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type {
  ParallelWaggleGroupRecord,
  ParallelWaggleMemberRecord,
} from '../../ports/parallel-waggle-group-repository'
import { runMigrations } from '../../services/database-migration-runner'
import { APP_MIGRATIONS } from '../../services/database-migrations'
import {
  insertSession,
  withMigrationDatabase,
} from '../../services/__tests__/database-migrations.test-harness'
import { makeSqliteParallelWaggleGroupRepository } from '../sqlite-parallel-waggle-group-repository'

let folder = ''
beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-pw-repository-'))
})
afterEach(async () => {
  await fs.rm(folder, { recursive: true, force: true })
})

const MODEL = SupportedModelId('anthropic/claude-sonnet-5-5')

function groupRecord(id: string, key = `key-${id}`) {
  const record = {
    id: ParallelWaggleGroupId(id),
    idempotencyKey: key,
    projectPath: '/projects/app',
    title: 'Title',
    promptText: 'Prompt',
    promptAttachmentIds: ['kept-1'],
    baseRef: 'main',
    baseCommit: 'c'.repeat(40),
    workspace: 'separate-worktrees',
    autoFuse: true,
    fusionModel: MODEL,
    fusionThinkingLevel: 'high',
    autoFusionState: 'waiting',
    autoFusionClaimedAt: null,
    autoFusionMemberId: null,
    status: 'active',
    createdAt: 1,
    updatedAt: 1,
  } satisfies ParallelWaggleGroupRecord
  return record
}

function memberRecord(
  id: string,
  groupId: string,
  overrides: Partial<ParallelWaggleMemberRecord> = {},
) {
  const record = {
    id: ParallelWaggleMemberId(id),
    groupId: ParallelWaggleGroupId(groupId),
    sessionId: null,
    commandKey: 'create-1',
    role: 'attempt',
    model: MODEL,
    thinkingLevel: 'low',
    index: 0,
    workspace: 'worktree',
    fusion: null,
    launchPrompt: null,
    launchAttachmentIds: [],
    state: 'preparing',
    membership: 'active',
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  } satisfies ParallelWaggleMemberRecord
  return record
}

const run = <A>(
  body: (input: {
    readonly sql: SqlClient.SqlClient
    readonly repository: ReturnType<typeof makeSqliteParallelWaggleGroupRepository>
  }) => Effect.Effect<A, unknown, SqlClient.SqlClient>,
) =>
  withMigrationDatabase(folder, (sql) =>
    Effect.gen(function* () {
      yield* runMigrations(APP_MIGRATIONS)
      return yield* body({ sql, repository: makeSqliteParallelWaggleGroupRepository(sql) })
    }),
  )

describe('the Parallel Waggle group repository on SQLite', () => {
  it('writes a group and its members together and reads them back', async () => {
    const read = await run(({ repository }) =>
      Effect.gen(function* () {
        yield* repository.insertGroup(groupRecord('g1'), [
          memberRecord('m1', 'g1', { index: 0 }),
          memberRecord('m2', 'g1', { index: 1, launchAttachmentIds: ['a'] }),
        ])
        return {
          group: yield* repository.findGroupByKey('key-g1'),
          members: yield* repository.listMembers(ParallelWaggleGroupId('g1')),
          unlaunched: yield* repository.listUnlaunchedMembers(),
        }
      }),
    )
    expect(read.group).toEqual(groupRecord('g1'))
    expect(read.members.map((member) => member.id)).toEqual(['m1', 'm2'])
    expect(read.members[1]?.launchAttachmentIds).toEqual(['a'])
    expect(read.unlaunched).toHaveLength(2)
  })

  it('refuses a second group with the same idempotency key and writes none of its members', async () => {
    const result = await run(({ repository, sql }) =>
      Effect.gen(function* () {
        yield* repository.insertGroup(groupRecord('g1', 'same'), [memberRecord('m1', 'g1')])
        const exit = yield* Effect.exit(
          repository.insertGroup(groupRecord('g2', 'same'), [memberRecord('m2', 'g2')]),
        )
        const rows = yield* sql<{ readonly id: string }>`SELECT id FROM parallel_waggle_members`
        return { failed: exit._tag === 'Failure', rows }
      }),
    )
    expect(result.failed).toBe(true)
    expect(result.rows).toEqual([{ id: 'm1' }])
  })

  it('claims the automatic Fusion for one caller only, and records its member in one step', async () => {
    const result = await run(({ repository }) =>
      Effect.gen(function* () {
        const id = ParallelWaggleGroupId('g1')
        yield* repository.insertGroup(groupRecord('g1'), [memberRecord('m1', 'g1')])
        const first = yield* repository.claimAutoFusion(id, 50)
        const second = yield* repository.claimAutoFusion(id, 60)
        const claimed = yield* repository.getGroup(id)
        yield* repository.insertAutoFusionMember(
          memberRecord('fusion-1', 'g1', {
            role: 'fusion',
            commandKey: 'auto:g1',
            fusion: { mode: 'answers', sourceMemberIds: [ParallelWaggleMemberId('m1')] },
          }),
        )
        return { first, second, claimed, recorded: yield* repository.getGroup(id) }
      }),
    )
    expect([result.first, result.second]).toEqual([true, false])
    expect(result.claimed).toMatchObject({
      autoFusionState: 'started',
      autoFusionClaimedAt: 50,
      autoFusionMemberId: null,
    })
    expect(result.recorded?.autoFusionMemberId).toBe('fusion-1')
  })

  it('releases unrecorded claims globally or for one group and keeps one that planned a Fusion', async () => {
    const result = await run(({ repository }) =>
      Effect.gen(function* () {
        for (const id of ['lost', 'other-lost', 'planned']) {
          yield* repository.insertGroup(groupRecord(id), [memberRecord(`m-${id}`, id)])
          yield* repository.claimAutoFusion(ParallelWaggleGroupId(id), 5)
        }
        yield* repository.insertAutoFusionMember(
          memberRecord('fusion-planned', 'planned', {
            role: 'fusion',
            commandKey: 'auto:planned',
            fusion: { mode: 'answers', sourceMemberIds: [] },
          }),
        )
        const scoped = yield* repository.releaseUnrecordedAutoFusionClaims(
          ParallelWaggleGroupId('other-lost'),
        )
        const stillClaimed = (yield* repository.getGroup(ParallelWaggleGroupId('lost')))
          ?.autoFusionState
        const released = yield* repository.releaseUnrecordedAutoFusionClaims()
        const stateOf = (id: string) =>
          repository.getGroup(ParallelWaggleGroupId(id)).pipe(Effect.map((g) => g?.autoFusionState))
        return {
          scoped,
          stillClaimed,
          released,
          states: yield* Effect.all([stateOf('lost'), stateOf('other-lost'), stateOf('planned')]),
        }
      }),
    )
    expect(result).toEqual({
      scoped: 1,
      stillClaimed: 'started',
      released: 1,
      states: ['waiting', 'waiting', 'started'],
    })
  })

  it('removes a member row with its Session, and the claim still names the deleted Fusion', async () => {
    const result = await run(({ repository, sql }) =>
      Effect.gen(function* () {
        yield* insertSession(sql, 'session-a')
        yield* insertSession(sql, 'session-fusion')
        yield* repository.insertGroup(groupRecord('g1'), [memberRecord('m1', 'g1')])
        yield* repository.claimAutoFusion(ParallelWaggleGroupId('g1'), 5)
        yield* repository.insertAutoFusionMember(
          memberRecord('fusion-1', 'g1', {
            role: 'fusion',
            commandKey: 'auto:g1',
            fusion: { mode: 'answers', sourceMemberIds: [] },
          }),
        )
        yield* repository.setMemberSession(ParallelWaggleMemberId('m1'), SessionId('session-a'))
        yield* repository.setMemberSession(
          ParallelWaggleMemberId('fusion-1'),
          SessionId('session-fusion'),
        )
        yield* sql`DELETE FROM sessions WHERE id = 'session-fusion'`
        const members = yield* repository.listMembers(ParallelWaggleGroupId('g1'))
        return {
          members: members.map((member) => member.id),
          group: yield* repository.getGroup(ParallelWaggleGroupId('g1')),
          released: yield* repository.releaseUnrecordedAutoFusionClaims(),
        }
      }),
    )
    expect(result.members).toEqual(['m1'])
    expect(result.group).toMatchObject({
      autoFusionState: 'started',
      autoFusionMemberId: 'fusion-1',
    })
    expect(result.released).toBe(0)
  })

  it('deletes members with their group, and finds a command’s members only in its own group', async () => {
    const result = await run(({ repository, sql }) =>
      Effect.gen(function* () {
        yield* repository.insertGroup(groupRecord('g1'), [memberRecord('m1', 'g1')])
        yield* repository.insertGroup(groupRecord('g2'), [memberRecord('m2', 'g2')])
        const scoped = yield* repository.findMembersByCommandKey(
          ParallelWaggleGroupId('g1'),
          'create-1',
        )
        yield* sql`DELETE FROM parallel_waggle_groups WHERE id = 'g1'`
        const rows = yield* sql<{ readonly id: string }>`SELECT id FROM parallel_waggle_members`
        return { scoped: scoped.map((member) => member.id), rows }
      }),
    )
    expect(result.scoped).toEqual(['m1'])
    expect(result.rows).toEqual([{ id: 'm2' }])
  })

  it('finds the member of a Session, and lists only the planned members of active groups', async () => {
    const result = await run(({ repository, sql }) =>
      Effect.gen(function* () {
        yield* insertSession(sql, 'session-a')
        yield* repository.insertGroup(groupRecord('g1'), [
          memberRecord('m1', 'g1'),
          memberRecord('m2', 'g1', { index: 1 }),
        ])
        yield* repository.insertGroup(groupRecord('g2'), [memberRecord('m3', 'g2')])
        yield* repository.setMemberSession(ParallelWaggleMemberId('m1'), SessionId('session-a'))
        yield* repository.setGroupStatus(ParallelWaggleGroupId('g2'), 'dissolved')
        return {
          found: (yield* repository.findMemberBySession(SessionId('session-a')))?.id,
          unlaunched: (yield* repository.listUnlaunchedMembers()).map((member) => member.id),
          active: (yield* repository.listActiveGroups()).map((group) => group.id),
        }
      }),
    )
    expect(result).toEqual({ found: 'm1', unlaunched: ['m2'], active: ['g1'] })
  })

  it('round-trips prompt variants, member variant labels and group renames', async () => {
    const result = await run(({ repository }) =>
      Effect.gen(function* () {
        const id = ParallelWaggleGroupId('g-variants')
        const record: ParallelWaggleGroupRecord = {
          ...groupRecord('g-variants'),
          variants: [
            { label: 'A', promptText: 'First prompt', attachmentIds: ['att-a'] },
            { label: 'B', promptText: 'Second prompt', attachmentIds: ['att-b'] },
          ],
        }
        yield* repository.insertGroup(record, [
          memberRecord('m1', 'g-variants', {
            index: 0,
            variantLabel: 'A',
            launchPrompt: 'First prompt',
          }),
          memberRecord('m2', 'g-variants', {
            index: 1,
            variantLabel: 'B',
            launchPrompt: 'Second prompt',
          }),
        ])
        yield* repository.setGroupTitle(id, 'Renamed A/B group')
        return {
          group: yield* repository.getGroup(id),
          members: yield* repository.listMembers(id),
        }
      }),
    )
    expect(result.group?.title).toBe('Renamed A/B group')
    expect(result.group?.variants).toEqual([
      { label: 'A', promptText: 'First prompt', attachmentIds: ['att-a'] },
      { label: 'B', promptText: 'Second prompt', attachmentIds: ['att-b'] },
    ])
    expect(result.members.map((member) => member.variantLabel)).toEqual(['A', 'B'])
  })
})
