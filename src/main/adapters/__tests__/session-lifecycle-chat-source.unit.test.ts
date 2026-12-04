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
import { lifecycleRootForCommand } from '../session-lifecycle-workspace-plan'

const root = mkdtempSync(path.join(tmpdir(), 'openwaggle-chat-source-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const CHAT_FOLDER = '/home/.openwaggle/chats/2026-11-12-split-the-rent-chat0001'

/**
 * A Chat and its Worker bound to the Chat folder, and a Session with no project bound to nothing
 * (a Pi CLI one).
 */
function sourceRoot(command: Parameters<typeof lifecycleRootForCommand>[1]) {
  return Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql.unsafe(`CREATE TABLE sessions (id TEXT PRIMARY KEY, project_path TEXT)`)
      yield* sql.unsafe(
        `CREATE TABLE workspace_resources (id TEXT PRIMARY KEY, kind TEXT, working_path TEXT)`,
      )
      yield* sql.unsafe(
        `CREATE TABLE session_workspace_bindings (session_id TEXT PRIMARY KEY, workspace_id TEXT)`,
      )
      yield* sql`INSERT INTO sessions (id, project_path) VALUES (${'chat-1'}, ${null})`
      yield* sql`INSERT INTO sessions (id, project_path) VALUES (${'chat-worker'}, ${null})`
      yield* sql`INSERT INTO sessions (id, project_path) VALUES (${'pi-cli'}, ${null})`
      yield* sql`
        INSERT INTO workspace_resources (id, kind, working_path)
        VALUES (${'workspace-chat'}, ${'chat-folder'}, ${CHAT_FOLDER})
      `
      yield* sql`
        INSERT INTO session_workspace_bindings (session_id, workspace_id)
        VALUES (${'chat-1'}, ${'workspace-chat'}), (${'chat-worker'}, ${'workspace-chat'})
      `
      return yield* lifecycleRootForCommand(sql, command)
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

describe('a lifecycle command from a Session with no project (ADR 0075)', () => {
  it('refuses to fork a Chat, which has no project to fork into', async () => {
    const failure = await sourceRoot({
      operation: 'fork',
      sourceSessionId: 'chat-1',
    }).catch((error: unknown) => error)

    expect(describeLocalSessionServerError(failure)).toContain('source-session-has-no-project')
  })

  it("refuses to fork a Chat's Worker, which would make a second root in the Chat folder", async () => {
    const failure = await sourceRoot({
      operation: 'fork',
      sourceSessionId: 'chat-worker',
    }).catch((error: unknown) => error)

    expect(describeLocalSessionServerError(failure)).toContain('source-session-has-no-project')
  })

  it("roots a Worker of a Chat's Worker in the same Chat folder", async () => {
    await expect(
      sourceRoot(fromPartial({ operation: 'spawn', parentSessionId: 'chat-worker' })),
    ).resolves.toEqual({ rootPath: CHAT_FOLDER, chat: true })
  })

  it('refuses to spawn from a Session with no project that is not a Chat', async () => {
    const failure = await sourceRoot(
      fromPartial({ operation: 'spawn', parentSessionId: 'pi-cli' }),
    ).catch((error: unknown) => error)

    expect(describeLocalSessionServerError(failure)).toContain('source-session-has-no-project')
  })
})
