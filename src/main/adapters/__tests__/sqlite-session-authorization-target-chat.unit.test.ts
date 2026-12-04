import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import * as SqliteClient from '../../services/sqlite-client'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SessionAuthorizationTargetRepository } from '../../ports/session-authorization-target-repository'
import { SQLITE_PREPARE_CACHE_SIZE } from '../../services/database-constants'
import { SESSION_CONTROL_TARGET_SCHEMA_STATEMENTS } from '../../services/session-host-target-schema'
import { describeLocalSessionServerError } from '../../session-host/local-session-server-frame'
import { SqliteSessionAuthorizationTargetRepositoryLive } from '../sqlite-session-authorization-target-repository'

const CHAT_FOLDER = '/home/.openwaggle/chats/2026-11-12-split-the-rent-chat0001'

function makeLayer(filename: string) {
  const sqlite = SqliteClient.layer({ filename, prepareCacheSize: SQLITE_PREPARE_CACHE_SIZE })
  const schema = Layer.effectDiscard(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql.unsafe(`
        CREATE TABLE sessions (
          id TEXT PRIMARY KEY,
          pi_session_id TEXT NOT NULL UNIQUE,
          project_path TEXT,
          title TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        )
      `)
      for (const statement of SESSION_CONTROL_TARGET_SCHEMA_STATEMENTS) {
        yield* sql.unsafe(statement)
      }
      for (const id of ['chat', 'cutover']) {
        yield* sql`
          INSERT INTO sessions (id, pi_session_id, project_path, title, created_at, updated_at)
          VALUES (${id}, ${`pi-${id}`}, ${null}, ${id}, ${1}, ${1})
        `
        yield* sql`
          INSERT INTO session_execution_profiles (
            session_id, profile_json, authority_origin_caller_id,
            authorization_ceiling, created_at, updated_at
          ) VALUES (${id}, ${'{}'}, ${'local-user'}, ${'yolo'}, ${1}, ${1})
        `
      }
      yield* sql`
        INSERT INTO workspace_resources (
          id, project_path, kind, working_path, lifecycle_state, created_at, updated_at
        ) VALUES (${'workspace-chat'}, ${null}, ${'chat-folder'}, ${CHAT_FOLDER}, ${'ready'}, 1, 1)
      `
      yield* sql`
        INSERT INTO session_workspace_bindings (session_id, workspace_id, bound_at)
        VALUES (${'chat'}, ${'workspace-chat'}, 1)
      `
    }).pipe(Effect.provide(sqlite)),
  )
  return Layer.mergeAll(
    sqlite,
    schema,
    SqliteSessionAuthorizationTargetRepositoryLive.pipe(Layer.provide(sqlite)),
  )
}

describe('the authorization target of a Chat (ADR 0075)', () => {
  let root = ''

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-auth-target-chat-'))
  })

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })

  it('is the Chat and its folder, with no project', async () => {
    const target = await Effect.runPromise(
      Effect.gen(function* () {
        const repository = yield* SessionAuthorizationTargetRepository
        return yield* repository.resolve('chat')
      }).pipe(Effect.provide(makeLayer(path.join(root, 'chat.sqlite')))),
    )

    expect(target).toEqual({
      sessionId: 'chat',
      workingPath: CHAT_FOLDER,
      hiveRootSessionId: 'chat',
      authorizationCeiling: 'yolo',
    })
  })

  it('still refuses a Session with no project that is not a Chat', async () => {
    const failure = await Effect.runPromise(
      Effect.gen(function* () {
        const repository = yield* SessionAuthorizationTargetRepository
        return yield* repository.resolve('cutover')
      }).pipe(Effect.provide(makeLayer(path.join(root, 'cutover.sqlite')))),
    ).catch((error: unknown) => error)

    expect(describeLocalSessionServerError(failure)).toContain('session-project-missing')
  })
})
