import {
  type LinkedChangeRequestSnapshot,
  MAX_SESSION_CHANGE_REQUEST_LINKS,
} from '@shared/types/linked-change-request'
import {
  answeredByGitHub,
  linkedChangeRequestIdentityFromUrl,
  linkedChangeRequestKey,
} from '@shared/utils/change-request-url'
import * as Effect from 'effect/Effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import { SESSION_CHANGE_REQUEST_LINK_SCHEMA_STATEMENTS } from './session-host-change-request-link-schema'
import type { AppMigration } from './database-migrations'
import { CHANGE_REQUEST_LINK_MIGRATION_ID } from './session-host-schema-identity'

interface ChangeRequestOutputRow {
  readonly session_id: string
  readonly title: string
  readonly locator: string
  readonly created_at: number
}

/** The change requests Sessions created before links existed: their newest 50 Outputs each. */
function changeRequestOutputs(sql: SqlClient.SqlClient) {
  return sql<ChangeRequestOutputRow>`
    SELECT session_id, title, locator, created_at FROM (
      SELECT session_id, title, locator, created_at,
        ROW_NUMBER() OVER (
          PARTITION BY session_id ORDER BY updated_at DESC, id ASC
        ) AS position
      FROM session_resources
      WHERE kind = 'change-request' AND is_output = 1 AND locator IS NOT NULL
    )
    WHERE position <= ${MAX_SESSION_CHANGE_REQUEST_LINKS}
  `
}

function titleSnapshot(title: string, readAt: number) {
  const snapshot: LinkedChangeRequestSnapshot = {
    title,
    state: null,
    headRef: null,
    baseRef: null,
    checks: null,
    reviewDecision: null,
    unresolvedCommentCount: null,
    updatedAt: null,
    readAt,
  }
  return snapshot
}

/** The table and its index; `IF NOT EXISTS`, as a fresh target schema already has both. */
const CREATE_LINK_SCHEMA_STATEMENTS = SESSION_CHANGE_REQUEST_LINK_SCHEMA_STATEMENTS.map(
  (statement) => statement.replace(/^\s*CREATE (TABLE|INDEX) /u, 'CREATE $1 IF NOT EXISTS '),
)

/**
 * Creates the links table, then links every change request a Session created through the
 * composer or a stacked action, which was recorded only as a Session Output. Each becomes a
 * `composer` link, so the Outputs and the links agree; the Outputs stay as they are, and the
 * Change request inspector still reads them. The runner executes `run` before `statements`, so
 * the table is created here, before the backfill writes to it.
 */
function linkRecordedChangeRequests(sql: SqlClient.SqlClient) {
  return Effect.gen(function* () {
    for (const statement of CREATE_LINK_SCHEMA_STATEMENTS) yield* sql.unsafe(statement)
    for (const output of yield* changeRequestOutputs(sql)) {
      // OpenWaggle's own driver created it, so a GitHub-shaped URL is on a GitHub host.
      const identity = linkedChangeRequestIdentityFromUrl(output.locator, answeredByGitHub)
      if (!identity) continue
      yield* sql`
        INSERT OR IGNORE INTO session_change_request_links (
          session_id, request_key, provider, host, owner, repository, number, url, source,
          linked_at, dismissed_at, snapshot_json
        ) VALUES (
          ${output.session_id}, ${linkedChangeRequestKey(identity)}, ${identity.provider},
          ${identity.host}, ${identity.owner}, ${identity.repository}, ${identity.number},
          ${identity.url}, ${'composer'}, ${output.created_at}, ${null},
          ${JSON.stringify(titleSnapshot(output.title, output.created_at))}
        )
      `
    }
  })
}

/** Linked change requests (glossary: Linked change request); a fresh target schema has the table. */
export const CHANGE_REQUEST_LINK_MIGRATION = {
  id: CHANGE_REQUEST_LINK_MIGRATION_ID,
  name: 'session-change-request-links',
  statements: [],
  run: linkRecordedChangeRequests,
} satisfies AppMigration
