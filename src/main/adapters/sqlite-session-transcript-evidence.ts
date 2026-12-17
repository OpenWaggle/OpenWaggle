import type * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import { tokenizeSessionTranscriptTerms } from '../services/session-transcript-term-tokenizer'
import { transcriptMatchSnippet } from './session-transcript-snippet'
import type { DiscoverySearchRequest, DiscoverySearchRow } from './sqlite-session-discovery-window'

const QUOTED_QUERY_DELIMITER_COUNT = 2
/** The most searched words a message is scored on; a longer query still matches Sessions. */
const EVIDENCE_TERM_LIMIT = 16

interface BestTranscriptNodeRow {
  readonly session_id: string
  readonly node_id: string
  readonly created_order: number
  readonly run_id: string | null
  readonly content: string | null
}

/** FTS phrases a message is scored on: the quoted phrase, or each searched word. */
function evidenceQuery(exactQuery: string) {
  const explicitPhrase =
    exactQuery.length >= QUOTED_QUERY_DELIMITER_COUNT &&
    exactQuery.startsWith('"') &&
    exactQuery.endsWith('"')
  const text = explicitPhrase ? exactQuery.slice(1, -1) : exactQuery
  const terms = [...new Set(tokenizeSessionTranscriptTerms(text))].slice(0, EVIDENCE_TERM_LIMIT)
  const clauses = explicitPhrase
    ? terms.length > 0
      ? [`"${text.replaceAll('"', '""')}"`]
      : []
    : terms.map((term) => `"${term}"`)
  return { clauses, terms }
}

/**
 * The best matching message of each Session: the one holding the most of the searched words (the
 * phrase, for a quoted search), and of those the most recent. The Session filter is applied after
 * each FTS row is found by its rowid (`+`), because probing the Session index once per listed
 * Session for every FTS row was 20 times slower on a real Host.
 */
function loadBestTranscriptNodes(
  sql: SqlClient.SqlClient,
  sessionIds: readonly string[],
  clauses: readonly string[],
) {
  return sql<BestTranscriptNodeRow>`
    WITH target_sessions AS MATERIALIZED (
      SELECT DISTINCT CAST(value AS TEXT) AS session_id FROM json_each(${JSON.stringify(sessionIds)})
    ), query_clauses AS MATERIALIZED (
      SELECT CAST(value AS TEXT) AS clause FROM json_each(${JSON.stringify(clauses)})
    ), clause_hits AS MATERIALIZED (
      SELECT search_rows.session_id, search_rows.node_id, search_rows.created_order,
        search_rows.search_rowid, query_clauses.clause
      FROM query_clauses
      JOIN session_node_search ON session_node_search MATCH query_clauses.clause
      JOIN session_node_search_rows AS search_rows
        ON search_rows.search_rowid = session_node_search.rowid
      WHERE +search_rows.session_id IN (SELECT session_id FROM target_sessions)
    ), node_coverage AS (
      SELECT session_id, node_id, created_order, search_rowid,
        COUNT(DISTINCT clause) AS covered
      FROM clause_hits GROUP BY node_id
    ), ranked AS (
      SELECT session_id, node_id, created_order, search_rowid,
        ROW_NUMBER() OVER (
          PARTITION BY session_id ORDER BY covered DESC, created_order DESC, node_id DESC
        ) AS position
      FROM node_coverage
    )
    SELECT ranked.session_id, ranked.node_id, ranked.created_order,
      json_extract(nodes.metadata_json, '$.openWaggle.runId') AS run_id,
      session_node_search.content
    FROM ranked
    JOIN session_nodes AS nodes ON nodes.id = ranked.node_id
    JOIN session_node_search ON session_node_search.rowid = ranked.search_rowid
    WHERE ranked.position = 1
  `
}

function matchedTranscript(row: DiscoverySearchRow) {
  return row.matched_fields.split(',').includes('transcript')
}

/**
 * Points each full-transcript match at its best matching message and gives it a snippet from it
 * (#622 decision 1, amended after stage 0). The search itself only finds the Sessions; it kept
 * the first message with a searched word and no snippet, which told the agent nothing about what
 * was said. A Session whose words are spread over several messages gets the one with the most.
 */
export function withBestTranscriptEvidence<Row extends DiscoverySearchRow>(
  sql: SqlClient.SqlClient,
  request: DiscoverySearchRequest,
  rows: readonly Row[],
) {
  const sessionIds = rows.filter(matchedTranscript).map((row) => row.session_id)
  const { clauses, terms } = evidenceQuery(request.query.query.trim())
  if (request.query.searchScope !== 'full-transcript' || sessionIds.length === 0) {
    return Effect.succeed(rows)
  }
  if (clauses.length === 0) return Effect.succeed(rows)
  return loadBestTranscriptNodes(sql, sessionIds, clauses).pipe(
    Effect.map((nodes) => {
      const bestBySession = new Map(nodes.map((node) => [node.session_id, node]))
      return rows.map((row) => {
        const best = matchedTranscript(row) ? bestBySession.get(row.session_id) : undefined
        if (!best) return row
        const snippet = transcriptMatchSnippet(best.content ?? '', terms)
        return {
          ...row,
          snippet: snippet || row.snippet,
          transcript_node_id: best.node_id,
          transcript_created_order: best.created_order,
          transcript_run_id: best.run_id,
        }
      })
    }),
  )
}
