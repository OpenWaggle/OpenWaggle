import * as SqlClient from 'effect/sql/SqlClient'
import type { ProjectUse } from '@shared/types/project-use'
import * as Effect from 'effect/Effect'
import { runStoreEffect } from '../store-runtime'

/**
 * **Project use** (CONTEXT.md): per project, the Sessions the person started there since `since`,
 * archived ones included and Workers left out (a Worker has a spawn or historical lineage row).
 * A project with none in that window is absent; the caller orders it after every listed one.
 */
export async function listProjectUse(since: number) {
  return runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const rows = yield* sql<{
        readonly project_path: string
        readonly session_count: number
        readonly last_session_at: number
      }>`
        SELECT sessions.project_path AS project_path,
          COUNT(*) AS session_count,
          MAX(sessions.created_at) AS last_session_at
        FROM sessions
        LEFT JOIN session_spawn_lineage AS live ON live.child_session_id = sessions.id
        LEFT JOIN session_lineage AS historical ON historical.session_id = sessions.id
        WHERE sessions.project_path IS NOT NULL
          AND sessions.created_at >= ${since}
          AND live.child_session_id IS NULL
          AND historical.session_id IS NULL
        GROUP BY sessions.project_path
      `
      return rows.map(
        (row) =>
          ({
            projectPath: row.project_path,
            sessionCount: row.session_count,
            lastSessionAt: row.last_session_at,
          }) satisfies ProjectUse,
      )
    }),
  )
}
