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

interface LinkFixture {
  readonly sessionId: string
  readonly provider: string
  readonly number: number
  readonly title: string | null
  readonly dismissedAt?: number
}

const LINKS: readonly LinkFixture[] = [
  { sessionId: 'queen', provider: 'github', number: 123, title: 'Fix the login flow' },
  { sessionId: 'worker', provider: 'gitlab', number: 45, title: 'Über cleanup' },
  { sessionId: 'other', provider: 'github', number: 77, title: 'Dismissed work', dismissedAt: 5 },
  { sessionId: 'other', provider: 'github', number: 9, title: null },
]

async function seededRuntime(file: string) {
  const runtime = makeRuntime(file)
  await runtime.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      for (const link of LINKS) {
        const url = `https://example.test/acme/widgets/pull/${String(link.number)}`
        const snapshot =
          link.title === null ? null : JSON.stringify({ title: link.title, readAt: 1 })
        yield* sql`
          INSERT INTO session_change_request_links (
            session_id, request_key, provider, host, owner, repository, number, url, source,
            linked_at, dismissed_at, snapshot_json
          ) VALUES (
            ${link.sessionId}, ${url}, ${link.provider}, ${'example.test'}, ${'acme'},
            ${'widgets'}, ${link.number}, ${url}, ${'person'}, ${1}, ${link.dismissedAt ?? null},
            ${snapshot}
          )
        `
      }
      // A snapshot that is not JSON must not fail the search for everyone else.
      yield* sql`
        INSERT INTO session_change_request_links (
          session_id, request_key, provider, number, url, source, linked_at, snapshot_json
        ) VALUES (
          ${'worker'}, ${'broken'}, ${'github'}, ${3}, ${'https://example.test/broken'},
          ${'person'}, ${1}, ${'{not json'}
        )
      `
    }),
  )
  return runtime
}

describe('SQLite Session catalog search by linked change request (#702 story 16)', () => {
  let temporaryRoot = ''
  const runtimes: ReturnType<typeof makeRuntime>[] = []

  beforeEach(async () => {
    temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-session-query-'))
  })

  afterEach(async () => {
    await Promise.all(runtimes.splice(0).map((runtime) => runtime.dispose()))
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  // Before the fix the catalog search read only titles and project paths, so each of these
  // queries found no Session (`catalogSearchFilter` in sqlite-session-query-catalog.ts).
  it.each([
    { searchText: '#123', found: ['queen'] },
    { searchText: '123', found: ['queen'] },
    { searchText: '!123', found: [] },
    { searchText: '!45', found: ['worker'] },
    { searchText: '#45', found: [] },
    { searchText: '12', found: [] },
    { searchText: 'login FLOW', found: ['queen'] },
    { searchText: 'ÜBER', found: ['worker'] },
    { searchText: '#77', found: [] },
    { searchText: 'dismissed work', found: [] },
    { searchText: 'private', found: ['other'] },
  ])('$searchText finds $found', async ({ searchText, found }) => {
    const runtime = await seededRuntime(path.join(temporaryRoot, 'linked.sqlite'))
    runtimes.push(runtime)
    const result = await executeQuery(runtime, {
      operation: 'list',
      searchText,
      archived: false,
      limit: 10,
    })
    expect(result.outcome.operation).toBe('list')
    const sessions = 'sessions' in result.outcome ? result.outcome.sessions : []
    expect(sessions.map((session) => session.sessionId)).toEqual(found)
  })
})
