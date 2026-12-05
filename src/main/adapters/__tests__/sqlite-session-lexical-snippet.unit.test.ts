import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadLexicalDiscoveryRows } from '../sqlite-session-lexical-search'
import { nativeRankingRequest } from './native-ranking.test-utils'
import { makeSessionQueryRuntime } from './sqlite-session-query-test-layer'

const LONG_TITLE =
  'one two three four five six seven eight nine ten eleven twelve markersnippet fourteen fifteen sixteen seventeen eighteen nineteen twenty twentyone twentytwo twentythree twentyfour'

describe('The snippet of a title match', () => {
  let temporaryRoot = ''
  let runtime: ReturnType<typeof makeSessionQueryRuntime>

  beforeEach(async () => {
    temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-lexical-snippet-'))
    runtime = makeSessionQueryRuntime(path.join(temporaryRoot, 'search.sqlite'))
  })

  afterEach(async () => {
    await runtime.dispose()
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  // The gap is bound to the statement, not written in it: the same text must reach FTS5.
  it('marks what it left out of a long title with a spaced ellipsis', async () => {
    const rows = await runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`
          INSERT INTO sessions (id, pi_session_id, title, created_at, updated_at)
          VALUES (${'snippet-session'}, ${'pi-snippet-session'}, ${LONG_TITLE}, 1, 1)
        `
        return yield* loadLexicalDiscoveryRows(
          sql,
          undefined,
          nativeRankingRequest({ query: 'markersnippet' }),
        )
      }),
    )

    const [row] = rows.filter((candidate) => candidate.session_id === 'snippet-session')
    expect(row?.matched_fields).toBe('title')
    expect(row?.snippet).toMatch(/^one two .* \u2026 $/u)
  })
})
