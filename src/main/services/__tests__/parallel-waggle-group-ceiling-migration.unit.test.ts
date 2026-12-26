import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CHANGE_REQUEST_WATCH_MIGRATION } from '../change-request-watch-migration'
import { runMigrations } from '../database-migration-runner'
import { APP_MIGRATIONS } from '../database-migrations'
import { PARALLEL_WAGGLE_GROUP_CEILING_MIGRATION } from '../parallel-waggle-group-ceiling-migration'
import { SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID } from '../session-host-schema-identity'
import { applyMigrations, withMigrationDatabase } from './database-migrations.test-harness'

let tmpRoot = ''

beforeEach(async () => {
  tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-parallel-waggle-ceiling-migration-'))
})

afterEach(async () => {
  await fs.rm(tmpRoot, { recursive: true, force: true })
})

function insertGroup(
  sql: Parameters<typeof applyMigrations>[0],
  id: string,
  ceiling: string | null,
) {
  return ceiling === null
    ? sql`INSERT INTO parallel_waggle_groups (
        id, idempotency_key, title, prompt_text, workspace_mode, fusion_thinking_level,
        created_at, updated_at
      ) VALUES (${id}, ${`key-${id}`}, ${'T'}, ${'P'}, ${'separate-worktrees'}, ${'medium'}, 1, 1)`
    : sql`INSERT INTO parallel_waggle_groups (
        id, idempotency_key, title, prompt_text, workspace_mode, fusion_thinking_level,
        authorization_ceiling, created_at, updated_at
      ) VALUES (${id}, ${`key-${id}`}, ${'T'}, ${'P'}, ${'separate-worktrees'}, ${'medium'},
        ${ceiling}, 1, 1)`
}

describe('Parallel Waggle group ceiling migration (ADR 0106)', () => {
  it('keeps id 104 right after the change request watches, within the range a Host supports', () => {
    expect(PARALLEL_WAGGLE_GROUP_CEILING_MIGRATION.id).toBe(104)
    expect(APP_MIGRATIONS.indexOf(PARALLEL_WAGGLE_GROUP_CEILING_MIGRATION)).toBe(
      APP_MIGRATIONS.indexOf(CHANGE_REQUEST_WATCH_MIGRATION) + 1,
    )
    expect(SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID).toBeGreaterThanOrEqual(
      PARALLEL_WAGGLE_GROUP_CEILING_MIGRATION.id,
    )
  })

  it('adds the columns to groups a database at 103 already holds, with no ceiling for them', async () => {
    const result = await withMigrationDatabase(tmpRoot, (sql) =>
      Effect.gen(function* () {
        yield* applyMigrations(sql, CHANGE_REQUEST_WATCH_MIGRATION.id)
        yield* sql`INSERT INTO parallel_waggle_groups (
            id, idempotency_key, title, prompt_text, workspace_mode, fusion_thinking_level,
            created_at, updated_at
          ) VALUES ('old', 'key-old', 'T', 'P', 'separate-worktrees', 'medium', 1, 1)`
        yield* runMigrations(APP_MIGRATIONS)
        yield* insertGroup(sql, 'asked', 'ask-for-approval')
        const rows = yield* sql<{
          readonly id: string
          readonly authorization_ceiling: string | null
          readonly authority_json: string | null
        }>`SELECT id, authorization_ceiling, authority_json FROM parallel_waggle_groups ORDER BY id`
        yield* sql`UPDATE parallel_waggle_groups SET authority_json = ${'{"capabilities":[],"scope":{}}'}
          WHERE id = 'asked'`
        const exit = yield* Effect.exit(insertGroup(sql, 'wrong', 'anything'))
        return { rows, rejected: exit._tag === 'Failure' }
      }),
    )
    expect(result.rows).toEqual([
      { id: 'asked', authorization_ceiling: 'ask-for-approval', authority_json: null },
      { id: 'old', authorization_ceiling: null, authority_json: null },
    ])
    expect(result.rejected).toBe(true)
  })
})
