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

  it('stores a group’s Authorization ceiling, capabilities and scope, and narrows them on request', async () => {
    const authority = {
      capabilities: ['sessions:create', 'sessions:start'],
      scope: { projectPaths: ['/projects/app'], exportRoots: ['/work'] },
    } as const
    const result = await run(({ repository }) =>
      Effect.gen(function* () {
        yield* repository.insertGroup(groupRecord('g1'), [memberRecord('m1', 'g1')])
        yield* repository.insertGroup(
          { ...groupRecord('g2'), authorizationCeiling: 'ask-for-approval', authority },
          [memberRecord('m2', 'g2')],
        )
        const person = yield* repository.getGroup(ParallelWaggleGroupId('g1'))
        yield* repository.setGroupHold(ParallelWaggleGroupId('g1'), {
          authorizationCeiling: 'ask-for-approval',
          authority: { capabilities: ['sessions:read'], scope: { all: true } },
        })
        return {
          person: [person?.authorizationCeiling, person?.authority],
          narrowed: (yield* repository.getGroup(ParallelWaggleGroupId('g1')))?.authority,
          narrowedCeiling: (yield* repository.getGroup(ParallelWaggleGroupId('g1')))
            ?.authorizationCeiling,
          asked: (yield* repository.getGroup(ParallelWaggleGroupId('g2')))?.authority,
        }
      }),
    )
    expect(result).toEqual({
      person: [null, null],
      narrowed: { capabilities: ['sessions:read'], scope: { all: true } },
      narrowedCeiling: 'ask-for-approval',
      asked: authority,
    })
  })

  it('deletes a group with its members, which frees their Sessions for another group', async () => {
    const result = await run(({ repository, sql }) =>
      Effect.gen(function* () {
        yield* insertSession(sql, 'session-1')
        yield* repository.insertGroup(groupRecord('g1'), [
          memberRecord('m1', 'g1', { sessionId: SessionId('session-1') }),
        ])
        yield* repository.deleteGroup(ParallelWaggleGroupId('g1'))
        const again = yield* repository.insertGroup(groupRecord('g2'), [
          memberRecord('m2', 'g2', { sessionId: SessionId('session-1') }),
        ])
        return { gone: yield* repository.getGroup(ParallelWaggleGroupId('g1')), again }
      }),
    )
    expect(result).toEqual({ gone: null, again: true })
  })
})
