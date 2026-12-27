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
 * - otherwise the newest spelling wins. For a link that is the later of its link and its
 *   dismissal (`linked_at`, `dismissed_at`), since a dismissal moves only `dismissed_at` and a
 *   relink both: what the person did last stands. For a draft it is the body changed last
 *   (`updated_at`). For a watch it is the one polled last (`updated_at`, which each poll moves),
 *   so its condition need not be the one the person set last. Every draft's comments join the
 *   draft that survives. A watch whose surviving link is dismissed goes, as a dismissal ends the
 *   watch of its own spelling.
 * Running it again changes nothing: no Source key is left with a letter to fold.
 */

/** The tables keyed by a request, each with the column that says which row is newest. */
const LINKS = ['session_change_request_links', 'MAX(linked_at, COALESCE(dismissed_at, 0))'] as const
const WATCHES = ['session_change_request_watches', 'updated_at'] as const
const DRAFTS = ['change_request_review_drafts', 'updated_at'] as const
const COMMENTS = 'change_request_review_draft_comments'

/** The Source keys stored with a letter `toLowerCase()` folds, by the key they fold to. */
function spellingsByFoldedKey(rows: readonly { readonly request_key: string }[]) {
  const spellings = new Map<string, string[]>()
  for (const { request_key: key } of rows) {
    const folded = key.toLowerCase()
    if (folded !== key) spellings.set(folded, [...(spellings.get(folded) ?? []), key])
  }
  return spellings
}

function foldSourceKeys(sql: SqlClient.SqlClient) {
  return Effect.gen(function* () {
    const rows = yield* sql.unsafe<{ readonly request_key: string }>(
      [LINKS[0], WATCHES[0], DRAFTS[0], COMMENTS]
        .map(
          (table) => `SELECT request_key FROM ${table} WHERE request_key GLOB 'tanstack-source:*'`,
        )
        .join(' UNION '),
    )
    for (const [folded, spellings] of spellingsByFoldedKey(rows)) {
      const mixed = `request_key IN (${spellings.map(() => '?').join()})`
      // Every column but the key, as the table has them when this migration runs.
      const copy = ([table, newest]: readonly [string, string]) =>
        Effect.gen(function* () {
          const columns = (yield* sql<{ readonly name: string }>`
            SELECT name FROM pragma_table_info(${table}) WHERE name <> 'request_key'
          `)
            .map(({ name }) => name)
            .join()
          yield* sql.unsafe(
            `INSERT OR IGNORE INTO ${table} (request_key, ${columns}) SELECT ?, ${columns} FROM ${table} WHERE ${mixed} ORDER BY ${newest} DESC`,
            [folded, ...spellings],
          )
        })
      const run = (statement: string, ...values: string[]) =>
        sql.unsafe(statement, [...values, ...spellings])
      yield* copy(LINKS)
      yield* copy(WATCHES)
      yield* run(`DELETE FROM ${WATCHES[0]} WHERE ${mixed}`)
      yield* sql.unsafe(
        `DELETE FROM ${WATCHES[0]} WHERE request_key = ? AND session_id IN (SELECT session_id FROM ${LINKS[0]} WHERE request_key = ? AND dismissed_at IS NOT NULL)`,
        [folded, folded],
      )
      yield* run(`DELETE FROM ${LINKS[0]} WHERE ${mixed}`)
      yield* copy(DRAFTS)
      yield* run(`UPDATE ${COMMENTS} SET request_key = ? WHERE ${mixed}`, folded)
      yield* run(`DELETE FROM ${DRAFTS[0]} WHERE ${mixed}`)
    }
  })
}

export const TANSTACK_SOURCE_REQUEST_KEY_MIGRATION = {
  id: TANSTACK_SOURCE_REQUEST_KEY_MIGRATION_ID,
  name: 'tanstack-source-request-key-case',
  statements: [],
  run: foldSourceKeys,
} satisfies AppMigration
