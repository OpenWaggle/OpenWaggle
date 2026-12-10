import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../database-migration-runner'
import { APP_MIGRATIONS } from '../database-migrations'
import { SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID } from '../session-host-schema-identity'
import { SESSION_PROJECT_MOVE_MIGRATION } from '../session-project-move-migration'
import { TERMINAL_OWNERSHIP_MIGRATION } from '../terminal-ownership-migration'
import { withMigrationDatabase } from './database-migrations.test-harness'

let tmpRoot = ''

beforeEach(async () => {
  tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-project-move-migration-'))
})

afterEach(async () => {
  await fs.rm(tmpRoot, { recursive: true, force: true })
})

describe('Session project move migration', () => {
  it('keeps id 94 and directly precedes the terminal ownership journal', () => {
    expect(SESSION_PROJECT_MOVE_MIGRATION.id).toBe(94)
    expect(APP_MIGRATIONS.indexOf(TERMINAL_OWNERSHIP_MIGRATION)).toBe(
      APP_MIGRATIONS.indexOf(SESSION_PROJECT_MOVE_MIGRATION) + 1,
    )
    expect(SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID).toBeGreaterThan(
      SESSION_PROJECT_MOVE_MIGRATION.id,
    )
  })

  it('records one move per Session, and forgets it with the Session', async () => {
    const result = await withMigrationDatabase(tmpRoot, (sql) =>
      Effect.gen(function* () {
        yield* sql.unsafe('PRAGMA foreign_keys = ON')
        yield* sql.unsafe('CREATE TABLE sessions (id TEXT PRIMARY KEY)')
        yield* sql`INSERT INTO sessions (id) VALUES (${'chat'})`
        yield* runMigrations([SESSION_PROJECT_MOVE_MIGRATION])
        yield* sql`
          INSERT INTO session_project_moves (session_id, project_path, moved_at)
          VALUES (${'chat'}, ${'/projects/gosafe'}, ${5})
        `
        // A Chat moves once: a second move of the same Session is refused.
        const second = yield* sql`
          INSERT INTO session_project_moves (session_id, project_path, moved_at)
          VALUES (${'chat'}, ${'/projects/derkit'}, ${6})
        `.pipe(Effect.result)
        const moves = yield* sql`SELECT session_id, project_path FROM session_project_moves`
        yield* sql`DELETE FROM sessions WHERE id = ${'chat'}`
        const afterDelete = yield* sql`SELECT session_id FROM session_project_moves`
        return { secondRefused: second._tag === 'Failure', moves, afterDelete }
      }),
    )

    expect(result.secondRefused).toBe(true)
    expect(result.moves).toEqual([{ session_id: 'chat', project_path: '/projects/gosafe' }])
    expect(result.afterDelete).toEqual([])
  })
})
