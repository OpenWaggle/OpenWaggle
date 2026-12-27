import * as Effect from 'effect/Effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import type { AppMigration } from './database-migrations'
import { TANSTACK_SOURCE_REQUEST_KEY_MIGRATION_ID } from './session-host-schema-identity'

/*
 * TanStack Source ignores the case of owner and repository names, so `linkedChangeRequestKey`
 * lower-cases a Source key from #702 PR 5 on, as it does a GitHub one. Keys stored before kept
 * the case of the URL they came from, and no lookup would find them again: this lower-cases them
 * once, in the links, their watches and the review drafts.
 *
 * The key is folded in JavaScript, with the `toLowerCase()` the lookup uses. SQLite's `lower()`
 * folds ASCII letters only, and a key can hold others: the URL's owner and repository are
 * decoded (`parseChangeRequestUrl`), and TanStack Source's documentation states no rule for
 * names that would keep them ASCII.
 *
 * Each row moves by a copy under the folded key and a delete of the old one, since the watches and
 * the draft comments refer to their parent's key. Where one request has rows under several
 * spellings, one row survives per Session (links, watches) or per request (drafts):
 * - a row already under the folded key stays, since the lookup found it before this change too;
 * - otherwise the newest spelling wins: the link linked last (`linked_at`), the watch and the
 *   draft changed last (`updated_at`), which hold what the person did last (a dismissal, a
 *   snapshot, a draft's body). Every draft's comments join the draft that survives.
 * Running it again changes nothing: no Source key is left with a letter to fold.
 */

const SOURCE_KEY_PREFIX = 'tanstack-source:'

const LINK_COLUMNS = `provider, host, owner, repository, number, url, source, linked_at, dismissed_at,
  snapshot_json`
const WATCH_COLUMNS = `until_condition, started_by, started_at, checks_running, state_json,
  pending_json, ending, comment_only_wakes, failed_reads, next_read_at, delivering_key, updated_at`
const DRAFT_COLUMNS = 'provider, host, owner, repository, number, body, updated_at'

/** The Source keys stored with a letter `toLowerCase()` folds, by the key they fold to. */
function spellingsByFoldedKey(rows: readonly { readonly request_key: string }[]) {
  const spellings = new Map<string, string[]>()
  for (const { request_key: key } of rows) {
    const folded = key.toLowerCase()
    if (folded === key) continue
    spellings.set(folded, [...(spellings.get(folded) ?? []), key])
  }
  return spellings
}

function moveKey(sql: SqlClient.SqlClient, folded: string, spellings: readonly string[]) {
  const mixed = sql.in(spellings)
  return Effect.gen(function* () {
    yield* sql`
      INSERT OR IGNORE INTO session_change_request_links (session_id, request_key, ${sql.unsafe(LINK_COLUMNS)})
      SELECT session_id, ${folded}, ${sql.unsafe(LINK_COLUMNS)}
      FROM session_change_request_links WHERE request_key IN ${mixed} ORDER BY linked_at DESC
    `
    yield* sql`
      INSERT OR IGNORE INTO session_change_request_watches (session_id, request_key, ${sql.unsafe(WATCH_COLUMNS)})
      SELECT session_id, ${folded}, ${sql.unsafe(WATCH_COLUMNS)}
      FROM session_change_request_watches WHERE request_key IN ${mixed} ORDER BY updated_at DESC
    `
    yield* sql`DELETE FROM session_change_request_watches WHERE request_key IN ${mixed}`
    yield* sql`DELETE FROM session_change_request_links WHERE request_key IN ${mixed}`
    yield* sql`
      INSERT OR IGNORE INTO change_request_review_drafts (request_key, ${sql.unsafe(DRAFT_COLUMNS)})
      SELECT ${folded}, ${sql.unsafe(DRAFT_COLUMNS)}
      FROM change_request_review_drafts WHERE request_key IN ${mixed} ORDER BY updated_at DESC
    `
    yield* sql`
      UPDATE change_request_review_draft_comments SET request_key = ${folded}
      WHERE request_key IN ${mixed}
    `
    yield* sql`DELETE FROM change_request_review_drafts WHERE request_key IN ${mixed}`
  })
}

function foldSourceKeys(sql: SqlClient.SqlClient) {
  return Effect.gen(function* () {
    const rows = yield* sql<{ readonly request_key: string }>`
      SELECT request_key FROM session_change_request_links
      WHERE substr(request_key, 1, ${SOURCE_KEY_PREFIX.length}) = ${SOURCE_KEY_PREFIX}
      UNION SELECT request_key FROM session_change_request_watches
      WHERE substr(request_key, 1, ${SOURCE_KEY_PREFIX.length}) = ${SOURCE_KEY_PREFIX}
      UNION SELECT request_key FROM change_request_review_drafts
      WHERE substr(request_key, 1, ${SOURCE_KEY_PREFIX.length}) = ${SOURCE_KEY_PREFIX}
      UNION SELECT request_key FROM change_request_review_draft_comments
      WHERE substr(request_key, 1, ${SOURCE_KEY_PREFIX.length}) = ${SOURCE_KEY_PREFIX}
    `
    for (const [folded, spellings] of spellingsByFoldedKey(rows)) {
      yield* moveKey(sql, folded, spellings)
    }
  })
}

export const TANSTACK_SOURCE_REQUEST_KEY_MIGRATION = {
  id: TANSTACK_SOURCE_REQUEST_KEY_MIGRATION_ID,
  name: 'tanstack-source-request-key-case',
  statements: [],
  run: foldSourceKeys,
} satisfies AppMigration
