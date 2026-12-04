import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import * as SqliteClient from '../../services/sqlite-client'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { afterAll, describe, expect, it } from 'vitest'
import { SQLITE_PREPARE_CACHE_SIZE } from '../../services/database-constants'
import { describeLocalSessionServerError } from '../../session-host/local-session-server-frame'
import { projectPathForLifecycleCommand } from '../session-lifecycle-workspace-plan'

const root = mkdtempSync(path.join(tmpdir(), 'openwaggle-chat-source-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

function sourceProject(command: Parameters<typeof projectPathForLifecycleCommand>[1]) {
  return Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql.unsafe(`CREATE TABLE sessions (id TEXT PRIMARY KEY, project_path TEXT)`)
      yield* sql`INSERT INTO sessions (id, project_path) VALUES (${'chat-1'}, ${null})`
      return yield* projectPathForLifecycleCommand(sql, command)
    }).pipe(
      Effect.provide(
        SqliteClient.layer({
          filename: path.join(root, `${String(Math.random())}.sqlite`),
          prepareCacheSize: SQLITE_PREPARE_CACHE_SIZE,
        }),
      ),
    ),
  )
}

describe('a lifecycle command from a Chat (ADR 0075)', () => {
  it('refuses to fork a Chat, which has no project to fork into yet', async () => {
    const failure = await sourceProject({
      operation: 'fork',
      sourceSessionId: 'chat-1',
    }).catch((error: unknown) => error)

    expect(describeLocalSessionServerError(failure)).toContain('source-session-has-no-project')
  })

  it('refuses to spawn a Worker from a Chat', async () => {
    const failure = await sourceProject(
      fromPartial({ operation: 'spawn', parentSessionId: 'chat-1' }),
    ).catch((error: unknown) => error)

    expect(describeLocalSessionServerError(failure)).toContain('source-session-has-no-project')
  })
})
