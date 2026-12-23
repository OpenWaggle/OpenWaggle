import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { afterAll, describe, expect, it } from 'vitest'
import { SQLITE_PREPARE_CACHE_SIZE } from '../../services/database-constants'
import * as SqliteClient from '../../services/sqlite-client'
import { forkedChatTitle } from '../session-lifecycle-workspace-plan'

const root = mkdtempSync(path.join(tmpdir(), 'openwaggle-chat-fork-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

/** A Chat that owns its folder, its Worker sharing the folder, and a Session of a project. */
function titleOfFork(command: Parameters<typeof forkedChatTitle>[1]) {
  return Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql.unsafe(
        `CREATE TABLE sessions (id TEXT PRIMARY KEY, project_path TEXT, title TEXT)`,
      )
      yield* sql.unsafe(`CREATE TABLE session_chat_folders (session_id TEXT, workspace_id TEXT)`)
      yield* sql`INSERT INTO sessions (id, project_path, title) VALUES (${'chat-1'}, ${null}, ${'Split the rent'})`
      yield* sql`INSERT INTO sessions (id, project_path, title) VALUES (${'chat-worker'}, ${null}, ${'Worker'})`
      yield* sql`INSERT INTO sessions (id, project_path, title) VALUES (${'project-1'}, ${'/repo'}, ${'Fix'})`
      yield* sql`INSERT INTO session_chat_folders (session_id, workspace_id) VALUES (${'chat-1'}, ${'workspace-chat'})`
      return yield* forkedChatTitle(sql, command)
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

describe('a fork of a Chat (ADR 0106)', () => {
  it('is a Chat, named from its source', async () => {
    await expect(titleOfFork({ operation: 'fork', sourceSessionId: 'chat-1' })).resolves.toBe(
      'Split the rent',
    )
  })

  it("is not one for a Chat's Worker, a project Session or a command that forks nothing", async () => {
    await expect(
      titleOfFork({ operation: 'fork', sourceSessionId: 'chat-worker' }),
    ).resolves.toBeNull()
    await expect(
      titleOfFork({ operation: 'fork', sourceSessionId: 'project-1' }),
    ).resolves.toBeNull()
    await expect(
      titleOfFork(fromPartial({ operation: 'spawn', parentSessionId: 'chat-1' })),
    ).resolves.toBeNull()
  })
})
