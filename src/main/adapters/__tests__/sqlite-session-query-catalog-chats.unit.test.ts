import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  executeSessionQuery as executeQuery,
  makeSessionQueryRuntime as makeRuntime,
} from './sqlite-session-query-test-layer'

// The sidebar's search reads this list with only a search text; Chats have no project (ADR 0075).
describe('SQLite Session catalog search over Chats', () => {
  let temporaryRoot = ''
  let runtime: ReturnType<typeof makeRuntime> | null = null

  beforeEach(async () => {
    temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-chat-query-'))
  })

  afterEach(async () => {
    await runtime?.dispose()
    runtime = null
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  it('finds a Chat by its title, though it has no project', async () => {
    runtime = makeRuntime(path.join(temporaryRoot, 'chat-search.sqlite'))
    await runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`
          INSERT INTO sessions (id, pi_session_id, project_path, title, created_at, updated_at)
          VALUES (${'chat-1'}, ${'pi-chat-1'}, ${null}, ${'Split the rent'}, ${1}, ${9})
        `
      }),
    )

    const result = await executeQuery(runtime, {
      operation: 'list',
      searchText: 'rent',
      archived: false,
      limit: 10,
    })

    expect(result.outcome).toMatchObject({
      operation: 'list',
      sessions: [{ sessionId: 'chat-1', title: 'Split the rent' }],
    })
  })
})
