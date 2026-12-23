import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { ParallelWaggleGroupId, ParallelWaggleMemberId, SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { insertSession } from '../../services/__tests__/database-migrations.test-harness'
import {
  groupRecord,
  memberRecord,
  type RepositoryTest,
  runOnRepository,
} from './sqlite-parallel-waggle-group-repository.test-support'

let folder = ''
beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-pw-repository-sessions-'))
})
afterEach(async () => {
  await fs.rm(folder, { recursive: true, force: true })
})

const run = <A>(body: (input: RepositoryTest) => Effect.Effect<A, unknown, SqlClient.SqlClient>) =>
  runOnRepository(folder, body)

describe('the Parallel Waggle group repository: Sessions and ceilings', () => {
  it('writes nothing when a member Session already holds a row, whatever its membership or group', async () => {
    const result = await run(({ repository, sql }) =>
      Effect.gen(function* () {
        yield* insertSession(sql, 'session-1')
        yield* insertSession(sql, 'session-2')
        yield* repository.insertGroup(groupRecord('g1'), [
          memberRecord('m1', 'g1', { sessionId: SessionId('session-1') }),
        ])
        yield* repository.setMembership([ParallelWaggleMemberId('m1')], 'detached')
        yield* repository.setGroupStatus(ParallelWaggleGroupId('g1'), 'archived')
        const refused = yield* repository.insertGroup(groupRecord('g2'), [
          memberRecord('m2', 'g2', { sessionId: SessionId('session-1') }),
          memberRecord('m3', 'g2', { sessionId: SessionId('session-2'), index: 1 }),
        ])
        const free = yield* repository.insertGroup(groupRecord('g3'), [
          memberRecord('m4', 'g3', { sessionId: SessionId('session-2') }),
        ])
        return {
          refused,
          free,
          g2: yield* repository.getGroup(ParallelWaggleGroupId('g2')),
          members: (yield* sql<{ readonly id: string }>`SELECT id FROM parallel_waggle_members
            ORDER BY id`).map((row) => row.id),
        }
      }),
    )
    expect(result.refused).toBe(false)
    expect(result.free).toBe(true)
    expect(result.g2).toBeNull()
    expect(result.members).toEqual(['m1', 'm4'])
  })

  it('stores a group’s Authorization ceiling and narrows it on request', async () => {
    const result = await run(({ repository }) =>
      Effect.gen(function* () {
        yield* repository.insertGroup(groupRecord('g1'), [memberRecord('m1', 'g1')])
        yield* repository.insertGroup(
          { ...groupRecord('g2'), authorizationCeiling: 'ask-for-approval' },
          [memberRecord('m2', 'g2')],
        )
        const person = yield* repository.getGroup(ParallelWaggleGroupId('g1'))
        yield* repository.setGroupCeiling(ParallelWaggleGroupId('g1'), 'ask-for-approval')
        return {
          person: person?.authorizationCeiling,
          narrowed: (yield* repository.getGroup(ParallelWaggleGroupId('g1')))?.authorizationCeiling,
          asked: (yield* repository.getGroup(ParallelWaggleGroupId('g2')))?.authorizationCeiling,
        }
      }),
    )
    expect(result).toEqual({
      person: null,
      narrowed: 'ask-for-approval',
      asked: 'ask-for-approval',
    })
  })
})
