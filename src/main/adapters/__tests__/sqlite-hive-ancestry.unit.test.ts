import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { HiveAncestry } from '../../ports/hive-ancestry'
import {
  insertSession,
  withMigrationDatabase,
} from '../../services/__tests__/database-migrations.test-harness'
import { runMigrations } from '../../services/database-migration-runner'
import { SqliteHiveAncestryLive } from '../sqlite-hive-ancestry'

let tmpRoot = ''

function insertSpawnEdge(
  sql: SqlClient.SqlClient,
  input: {
    readonly child: string
    readonly parent: string
    readonly root: string
    readonly depth: number
  },
) {
  return sql`
    INSERT INTO session_spawn_lineage (
      child_session_id, parent_session_id, parent_run_id, hive_root_session_id, depth, created_at
    ) VALUES (${input.child}, ${input.parent}, ${'run-parent'}, ${input.root}, ${input.depth}, ${1})
  `
}

function insertRun(
  sql: SqlClient.SqlClient,
  input: {
    readonly id: string
    readonly sessionId: string
    readonly status: string
    readonly updatedAt: number
  },
) {
  return sql`
    INSERT INTO session_runs (id, session_id, status, intent_json, created_at, updated_at)
    VALUES (${input.id}, ${input.sessionId}, ${input.status}, ${JSON.stringify({ callerId: 'gui:local-user' })},
      ${1}, ${input.updatedAt})
  `
}

function withAncestry<A>(
  seed: (sql: SqlClient.SqlClient) => Effect.Effect<unknown, unknown>,
  use: (ancestry: typeof HiveAncestry.Service) => Effect.Effect<A, unknown>,
) {
  return withMigrationDatabase(tmpRoot, (sql) =>
    Effect.gen(function* () {
      yield* runMigrations()
      yield* seed(sql)
      const ancestry = yield* Effect.provide(HiveAncestry, SqliteHiveAncestryLive)
      return yield* use(ancestry)
    }),
  )
}

describe('SqliteHiveAncestryLive (#692)', () => {
  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'hive-ancestry-'))
  })

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true })
  })

  it('returns deduplicated ancestors for live and recently updated Workers while skipping untouched parents and retired lineage', async () => {
    const result = await withAncestry(
      (sql) =>
        Effect.gen(function* () {
          for (const id of [
            'queen-live',
            'planner-live',
            'worker-starting',
            'worker-stopping',
            'queen-recent',
            'worker-recent',
            'queen-historical',
            'worker-historical',
            'standalone-root',
            'legacy-parent',
            'legacy-child',
          ]) {
            yield* insertSession(sql, id)
          }

          // Parent run referenced by session_spawn_lineage.parent_run_id foreign key (older than since).
          yield* insertRun(sql, {
            id: 'run-parent',
            sessionId: 'queen-live',
            status: 'completed',
            updatedAt: 1,
          })

          // Multi-level live Hive with two Workers sharing planner-live and queen-live.
          yield* insertSpawnEdge(sql, {
            child: 'planner-live',
            parent: 'queen-live',
            root: 'queen-live',
            depth: 1,
          })
          yield* insertSpawnEdge(sql, {
            child: 'worker-starting',
            parent: 'planner-live',
            root: 'queen-live',
            depth: 2,
          })
          yield* insertSpawnEdge(sql, {
            child: 'worker-stopping',
            parent: 'planner-live',
            root: 'queen-live',
            depth: 2,
          })
          // Live runs even with updated_at < since must refresh ancestors.
          yield* insertRun(sql, {
            id: 'run-starting',
            sessionId: 'worker-starting',
            status: 'starting',
            updatedAt: 50,
          })
          yield* insertRun(sql, {
            id: 'run-stopping',
            sessionId: 'worker-stopping',
            status: 'stopping',
            updatedAt: 50,
          })

          // Recently settled Worker.
          yield* insertSpawnEdge(sql, {
            child: 'worker-recent',
            parent: 'queen-recent',
            root: 'queen-recent',
            depth: 1,
          })
          yield* insertRun(sql, {
            id: 'run-recent',
            sessionId: 'worker-recent',
            status: 'completed',
            updatedAt: 200,
          })

          // Untouched historical Hive (settled before since).
          yield* insertSpawnEdge(sql, {
            child: 'worker-historical',
            parent: 'queen-historical',
            root: 'queen-historical',
            depth: 1,
          })
          yield* insertRun(sql, {
            id: 'run-historical',
            sessionId: 'worker-historical',
            status: 'completed',
            updatedAt: 99,
          })

          // Standalone root with an active Run has no ancestors.
          yield* insertRun(sql, {
            id: 'run-standalone',
            sessionId: 'standalone-root',
            status: 'active',
            updatedAt: 250,
          })

          // Retired task-runner lineage is not a Hive.
          yield* sql`
            INSERT INTO session_lineage (
              session_id, parent_session_id, delegation_state, created_at, updated_at
            )
            VALUES (${'legacy-child'}, ${'legacy-parent'}, ${'working'}, ${1}, ${1})
          `
          yield* insertRun(sql, {
            id: 'run-legacy',
            sessionId: 'legacy-child',
            status: 'active',
            updatedAt: 250,
          })
        }),
      (ancestry) =>
        Effect.all({
          ancestorsOfWorker: ancestry.ancestorsOf('worker-starting'),
          ancestorsOfLegacy: ancestry.ancestorsOf('legacy-child'),
          affected: ancestry.ancestorsWithWorkerActivitySince(100),
        }),
    )

    expect(result.ancestorsOfWorker).toEqual(['planner-live', 'queen-live'])
    expect(result.ancestorsOfLegacy).toEqual([])
    expect(result.affected).toEqual(['planner-live', 'queen-live', 'queen-recent'])
  })
})
