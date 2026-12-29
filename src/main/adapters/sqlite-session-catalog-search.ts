import type * as SqlClient from 'effect/sql/SqlClient'
import { changeRequestSearchMatch } from '@shared/utils/change-request-search-match'
import * as Effect from 'effect/Effect'

const MINIMUM_TRIGRAM_SEARCH_LENGTH = 3

interface LinkSearchRow {
  readonly session_id: string
  readonly provider: string | null
  readonly number: number | null
  /** The snapshot's title: a string, or null before the Host read the request. */
  readonly title: unknown
}

/**
 * The Sessions whose linked change request the catalog search text names (#702, story 16): by
 * its number or the words of its title, as `changeRequestSearchMatch` decides. A link the person
 * dismissed does not count.
 *
 * The title lives in the link's snapshot. It is matched here rather than in SQL, because SQLite's
 * `lower()` and `LIKE` fold only ASCII case and the sidebar folds Unicode case. A snapshot that is
 * not valid JSON reads as having no title rather than failing the search.
 */
function linkedRequestSearchSessionIds(sql: SqlClient.SqlClient, searchText: string) {
  return sql<LinkSearchRow>`
    SELECT session_id, provider, number,
      CASE WHEN json_valid(snapshot_json) THEN json_extract(snapshot_json, '$.title') END AS title
    FROM session_change_request_links
    WHERE dismissed_at IS NULL
  `.pipe(
    Effect.map((rows) => {
      const ids = new Set<string>()
      for (const row of rows) {
        if (ids.has(row.session_id)) continue
        const title = typeof row.title === 'string' ? row.title : null
        const request = { provider: row.provider, number: row.number, title }
        if (changeRequestSearchMatch(request, searchText) !== null) ids.add(row.session_id)
      }
      return [...ids]
    }),
  )
}

/**
 * The catalog search's condition on `sessions`: the Session's title or project path holds the
 * text, or one of its linked change requests matches it.
 */
export function catalogSearchFilter(sql: SqlClient.SqlClient, searchText: string | undefined) {
  const text = searchText?.trim() ?? ''
  if (text === '') return Effect.succeed(sql.literal('TRUE'))
  const textFilter = catalogTextFilter(sql, text.toLowerCase())
  return linkedRequestSearchSessionIds(sql, text).pipe(
    Effect.map((linked) =>
      linked.length === 0
        ? textFilter
        : sql`(${textFilter} OR sessions.id IN (
            SELECT value FROM json_each(${JSON.stringify(linked)})
          ))`,
    ),
  )
}

function catalogTextFilter(sql: SqlClient.SqlClient, query: string) {
  if (Array.from(query).length >= MINIMUM_TRIGRAM_SEARCH_LENGTH) {
    const ftsQuery = `"${query.replaceAll('"', '""')}"`
    return sql`sessions.id IN (
      SELECT session_id FROM session_catalog_search
      WHERE session_catalog_search MATCH ${ftsQuery}
    )`
  }
  const patterns = shortQueryCasings(query).map(
    (casing) =>
      `%${casing.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_')}%`,
  )
  return sql.or(
    patterns.flatMap((pattern) => [
      sql`sessions.title LIKE ${pattern} ESCAPE '\\'`,
      sql`COALESCE(sessions.project_path, '') LIKE ${pattern} ESCAPE '\\'`,
    ]),
  )
}

/**
 * Every lower/upper casing of a query too short for the trigram index. LIKE folds only ASCII
 * case, so `üb` must also be tried as `Üb`, `üB`, and `ÜB` to find "Über"; the query has at
 * most two characters, so that is at most four patterns.
 */
function shortQueryCasings(query: string) {
  return Array.from(query).reduce<readonly string[]>(
    (casings, character) => [
      ...new Set(
        casings.flatMap((casing) => [
          `${casing}${character.toLowerCase()}`,
          `${casing}${character.toUpperCase()}`,
        ]),
      ),
    ],
    [''],
  )
}
