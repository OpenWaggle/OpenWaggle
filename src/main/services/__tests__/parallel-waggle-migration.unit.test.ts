import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../database-migration-runner'
import { APP_MIGRATIONS } from '../database-migrations'
import { CHANGE_REQUEST_LINK_MIGRATION } from '../change-request-link-migration'
import { PARALLEL_WAGGLE_GROUP_MIGRATION } from '../parallel-waggle-migration'
import { SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID } from '../session-host-schema-identity'
import { insertSession, withMigrationDatabase } from './database-migrations.test-harness'

let tmpRoot = ''

beforeEach(async () => {
  tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-parallel-waggle-migration-'))
})

afterEach(async () => {
  await fs.rm(tmpRoot, { recursive: true, force: true })
})

function insertGroup(sql: Parameters<typeof insertSession>[0], id: string) {
  return sql`INSERT INTO parallel_waggle_groups (
      id, idempotency_key, title, prompt_text, workspace_mode, fusion_thinking_level, created_at, updated_at
    ) VALUES (${id}, ${`key-${id}`}, ${'Title'}, ${'Prompt'}, ${'separate-worktrees'}, ${'medium'}, ${1}, ${1})`
}

describe('Parallel Waggle group migration (ADR 0100)', () => {
  it('keeps id 102 right after the linked change requests, within the range a Host supports', () => {
    expect(PARALLEL_WAGGLE_GROUP_MIGRATION.id).toBe(102)
    expect(APP_MIGRATIONS.indexOf(PARALLEL_WAGGLE_GROUP_MIGRATION)).toBe(
      APP_MIGRATIONS.indexOf(CHANGE_REQUEST_LINK_MIGRATION) + 1,
    )
    expect(SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID).toBeGreaterThanOrEqual(
      PARALLEL_WAGGLE_GROUP_MIGRATION.id,
    )
  })

  it('creates both tables on a migrated database, and running it again changes nothing', async () => {
    const tables = await withMigrationDatabase(tmpRoot, (sql) =>
      Effect.gen(function* () {
        yield* runMigrations(APP_MIGRATIONS)
        for (const statement of PARALLEL_WAGGLE_GROUP_MIGRATION.statements) {
          yield* sql.unsafe(statement)
        }
        return yield* sql<{ readonly name: string }>`SELECT name FROM sqlite_master
          WHERE type = 'table' AND name LIKE 'parallel_waggle_%' ORDER BY name`
      }),
    )
    expect(tables.map((table) => table.name)).toEqual([
      'parallel_waggle_groups',
      'parallel_waggle_members',
    ])
  })

  it('removes a member row with its Session, and a group deletes its members', async () => {
    const counts = await withMigrationDatabase(tmpRoot, (sql) =>
      Effect.gen(function* () {
        yield* runMigrations(APP_MIGRATIONS)
        yield* sql`PRAGMA foreign_keys = ON`
        yield* insertSession(sql, 'session-1')
        yield* insertSession(sql, 'session-2')
        yield* insertGroup(sql, 'group-1')
        for (const [id, sessionId] of [
          ['member-1', 'session-1'],
          ['member-2', 'session-2'],
        ] as const) {
          yield* sql`INSERT INTO parallel_waggle_members (
              id, group_id, session_id, command_key, role, model, thinking_level, member_index,
              workspace, created_at, updated_at
            ) VALUES (${id}, ${'group-1'}, ${sessionId}, ${'key'}, ${'attempt'}, ${'anthropic/claude-sonnet-5-5'},
              ${'medium'}, ${0}, ${'worktree'}, ${1}, ${1})`
        }
        yield* sql`DELETE FROM sessions WHERE id = ${'session-1'}`
        const afterSessionDelete = yield* sql<{
          readonly count: number
        }>`SELECT COUNT(*) AS count FROM parallel_waggle_members`
        yield* sql`DELETE FROM parallel_waggle_groups WHERE id = ${'group-1'}`
        const afterGroupDelete = yield* sql<{
          readonly count: number
        }>`SELECT COUNT(*) AS count FROM parallel_waggle_members`
        return [afterSessionDelete[0]?.count, afterGroupDelete[0]?.count]
      }),
    )
    expect(counts).toEqual([1, 0])
  })

  it('lets a planned member wait for its Session, and refuses a Fusion without a mode', async () => {
    const outcome = await withMigrationDatabase(tmpRoot, (sql) =>
      Effect.gen(function* () {
        yield* runMigrations(APP_MIGRATIONS)
        yield* insertGroup(sql, 'group-1')
        yield* sql`INSERT INTO parallel_waggle_members (
            id, group_id, command_key, role, model, thinking_level, member_index, workspace, created_at, updated_at
          ) VALUES (${'planned'}, ${'group-1'}, ${'key'}, ${'attempt'}, ${'a/b'}, ${'low'}, ${0}, ${'worktree'}, ${1}, ${1})`
        return yield* Effect.result(
          sql`INSERT INTO parallel_waggle_members (
              id, group_id, command_key, role, model, thinking_level, member_index, workspace, created_at, updated_at
            ) VALUES (${'bad'}, ${'group-1'}, ${'key'}, ${'fusion'}, ${'a/b'}, ${'low'}, ${0}, ${'worktree'}, ${1}, ${1})`,
        )
      }),
    )
    expect(outcome._tag).toBe('Failure')
  })
})
