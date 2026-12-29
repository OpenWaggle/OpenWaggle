import * as Effect from 'effect/Effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { describe, expect, it } from 'vitest'
import { SQLITE_PREPARE_CACHE_SIZE } from '../../services/database-constants'
import * as SqliteClient from '../../services/sqlite-client'
import { readAskMessage } from '../parallel-waggle-ask-message'

function runWithAskFixture<A, E>(program: Effect.Effect<A, E, SqlClient.SqlClient>) {
  const layer = SqliteClient.layer({
    filename: ':memory:',
    prepareCacheSize: SQLITE_PREPARE_CACHE_SIZE,
  })
  return Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql.unsafe('CREATE TABLE sessions (id TEXT PRIMARY KEY, last_active_node_id TEXT)')
      yield* sql.unsafe(`CREATE TABLE session_nodes (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        parent_id TEXT,
        kind TEXT NOT NULL,
        path_depth INTEGER NOT NULL,
        content_json TEXT NOT NULL,
        metadata_json TEXT NOT NULL
      )`)
      yield* sql.unsafe(`CREATE TABLE turn_checkpoints (
        session_id TEXT NOT NULL,
        anchor_node_id TEXT NOT NULL,
        snapshot_ref TEXT,
        turn_index INTEGER NOT NULL
      )`)
      return yield* program
    }).pipe(Effect.provide(layer)),
  )
}

describe('readAskMessage', () => {
  it('skips Host-authored visualizationCheck user nodes and picks the latest person message', async () => {
    const result = await runWithAskFixture(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`INSERT INTO sessions (id, last_active_node_id) VALUES (${'session-1'}, ${'node-fix'})`
        yield* sql`
          INSERT INTO session_nodes (id, session_id, parent_id, kind, path_depth, content_json, metadata_json)
          VALUES
            (${'node-user'}, ${'session-1'}, ${null}, ${'user_message'}, ${1},
              ${JSON.stringify({ parts: [{ type: 'text', text: 'Plot monthly revenue' }] })},
              ${'{}'}),
            (${'node-fix'}, ${'session-1'}, ${'node-user'}, ${'user_message'}, ${2},
              ${JSON.stringify({ parts: [{ type: 'text', text: 'Visualization check failed: <visualization-check-data>...</visualization-check-data>' }] })},
              ${JSON.stringify({ visualizationCheck: { sources: [{ sourcePath: '/tmp/chart.html' }] } })})
        `
        const latest = yield* readAskMessage(sql, { sessionId: 'session-1' })
        const targeted = yield* readAskMessage(sql, {
          sessionId: 'session-1',
          messageNodeId: 'node-fix',
        })
        return { latest, targeted }
      }),
    )

    expect(result.latest).toEqual({
      message: { nodeId: 'node-user', text: 'Plot monthly revenue', hasAttachments: false },
      missing: false,
      checkpointCommit: null,
    })
    expect(result.targeted).toEqual({
      message: null,
      missing: true,
      checkpointCommit: null,
    })
  })
})
