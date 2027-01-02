import { LINKED_ISSUE_SUMMARY_MAX_SESSIONS } from '@shared/types/linked-issue'
import { SessionId } from '@shared/types/brand'
import { type LinkedIssueSnapshot, MAX_SESSION_ISSUE_LINKS } from '@shared/types/linked-issue'
import { linkedIssueKey } from '@shared/utils/issue-url'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as SqlClient from 'effect/sql/SqlClient'
import { SessionControlRepositoryError } from '../errors'
import {
  LinkedIssueRepository,
  type LinkedIssueUpsert,
  type LinkedIssueUpsertOutcome,
} from '../ports/linked-issue-repository'
import {
  groupLinkingSessions,
  type IssueLinkRow,
  issueLinkRowSchema,
  linkingSessionRowSchema,
  linkOf,
  linksOf,
  patchedSnapshot,
  snapshotContent,
  snapshotNeedsWrite,
  storedSnapshot,
} from './sqlite-linked-issue-rows'
import { ISSUE_LINK_COLUMNS, ISSUE_WATCH_SUMMARY_COLUMNS } from './sqlite-issue-watch-columns'
import { decodeSqlRows } from './sqlite-row-schema'

const TABLE = 'session_issue_links'

/** Every read of a link carries its watch, as a change request's does (glossary: Change request watch). */
const LINK_WITH_WATCH_COLUMNS = [
  ...ISSUE_LINK_COLUMNS.map((column) => `link.${column}`),
  ISSUE_WATCH_SUMMARY_COLUMNS,
].join(', ')
const LINK_WITH_WATCH = `session_issue_links AS link
  LEFT JOIN session_issue_watches AS watch
    ON watch.session_id = link.session_id AND watch.issue_key = link.issue_key`

function repositoryError(operation: string) {
  return (cause: unknown) => new SessionControlRepositoryError({ operation, cause })
}

function makeIssueLinkQueries(sql: SqlClient.SqlClient) {
  const decodeRows = decodeSqlRows(issueLinkRowSchema, TABLE)
  const linkColumns = sql.literal(LINK_WITH_WATCH_COLUMNS)
  const linkWithWatch = sql.literal(LINK_WITH_WATCH)

  const findRow = (sessionId: string, key: string) =>
    sql`
      SELECT ${linkColumns} FROM ${linkWithWatch}
      WHERE link.session_id = ${sessionId} AND link.issue_key = ${key}
    `.pipe(Effect.flatMap(decodeRows))

  const activeCount = (sessionId: string) =>
    sql<{ readonly count: number }>`
      SELECT COUNT(*) AS count FROM session_issue_links
      WHERE session_id = ${sessionId} AND dismissed_at IS NULL
    `.pipe(Effect.map((rows) => rows[0]?.count ?? 0))

  const sessionExists = (sessionId: string) =>
    sql<{ readonly found: number }>`
      SELECT EXISTS (SELECT 1 FROM sessions WHERE id = ${sessionId}) AS found
    `.pipe(Effect.map((rows) => rows[0]?.found === 1))

  const readBack = (sessionId: string, key: string) =>
    findRow(sessionId, key).pipe(
      Effect.flatMap((rows) => {
        const link = rows[0] ? linkOf(rows[0]) : null
        return link
          ? Effect.succeed(link)
          : Effect.fail(new Error(`Issue link ${key} of ${sessionId} could not be read back.`))
      }),
    )

  const list = (sessionIds: readonly string[] | null) =>
    (sessionIds === null
      ? sql`
          WITH recent AS (
            SELECT link.session_id, session.updated_at
            FROM session_issue_links AS link
            JOIN sessions AS session ON session.id = link.session_id
            WHERE link.dismissed_at IS NULL
            GROUP BY link.session_id
            ORDER BY session.updated_at DESC, link.session_id ASC
            LIMIT ${LINKED_ISSUE_SUMMARY_MAX_SESSIONS + 1}
          )
          SELECT ${linkColumns}
          FROM ${linkWithWatch}
          JOIN recent ON recent.session_id = link.session_id
          WHERE link.dismissed_at IS NULL
          ORDER BY recent.updated_at DESC, link.session_id ASC, link.linked_at ASC,
            link.issue_key ASC
        `
      : sql`
          SELECT ${linkColumns} FROM ${linkWithWatch}
          WHERE link.dismissed_at IS NULL AND link.session_id IN ${sql.in([...sessionIds])}
          ORDER BY link.session_id ASC, link.linked_at ASC, link.issue_key ASC
        `
    ).pipe(Effect.flatMap(decodeRows), Effect.map(linksOf))

  return { findRow, activeCount, sessionExists, readBack, list }
}

type IssueLinkQueries = ReturnType<typeof makeIssueLinkQueries>

function upsertNewIssueLink(
  sql: SqlClient.SqlClient,
  queries: IssueLinkQueries,
  input: LinkedIssueUpsert,
  key: string,
) {
  return Effect.gen(function* () {
    if (!(yield* queries.sessionExists(input.sessionId))) {
      return { status: 'session-not-found' } satisfies LinkedIssueUpsertOutcome
    }
    if ((yield* queries.activeCount(input.sessionId)) >= MAX_SESSION_ISSUE_LINKS) {
      return { status: 'limit-reached' } satisfies LinkedIssueUpsertOutcome
    }
    const snapshot = patchedSnapshot(null, input.snapshot, input.now)
    yield* sql`
      INSERT INTO session_issue_links (
        session_id, issue_key, tracker, host, owner, repository, number, url, source,
        linked_at, dismissed_at, snapshot_json
      ) VALUES (
        ${input.sessionId}, ${key}, ${input.identity.tracker}, ${input.identity.host},
        ${input.identity.owner}, ${input.identity.repository}, ${input.identity.number},
        ${input.identity.url}, ${input.source}, ${input.now}, ${null},
        ${snapshot === null ? null : JSON.stringify(snapshot)}
      )
    `
    const link = yield* queries.readBack(input.sessionId, key)
    return { status: 'linked', link, changed: true } satisfies LinkedIssueUpsertOutcome
  })
}

function writeUpdatedIssueLink(
  sql: SqlClient.SqlClient,
  input: LinkedIssueUpsert,
  key: string,
  restoring: boolean,
  current: LinkedIssueSnapshot | null,
  snapshot: LinkedIssueSnapshot | null,
) {
  const serialized = snapshot === null ? null : JSON.stringify(snapshot)
  if (restoring) {
    return sql`
      UPDATE session_issue_links
      SET dismissed_at = NULL, source = ${input.source}, linked_at = ${input.now},
        snapshot_json = ${serialized}
      WHERE session_id = ${input.sessionId} AND issue_key = ${key}
    `
  }
  if (!snapshotNeedsWrite(current, snapshot)) return Effect.void
  return sql`
    UPDATE session_issue_links
    SET snapshot_json = ${serialized}
    WHERE session_id = ${input.sessionId} AND issue_key = ${key}
  `
}

function upsertExistingIssueLink(
  sql: SqlClient.SqlClient,
  queries: IssueLinkQueries,
  input: LinkedIssueUpsert,
  key: string,
  existing: IssueLinkRow,
) {
  return Effect.gen(function* () {
    const stored = storedSnapshot(existing)
    const current = stored.ok ? stored.snapshot : null
    const snapshot = patchedSnapshot(current, input.snapshot, input.now)
    const restoring = existing.dismissed_at !== null
    if (restoring && (yield* queries.activeCount(input.sessionId)) >= MAX_SESSION_ISSUE_LINKS) {
      return { status: 'limit-reached' } satisfies LinkedIssueUpsertOutcome
    }
    const named = existing.tracker === null && input.identity.tracker !== null
    if (named) {
      yield* sql`
        UPDATE session_issue_links SET tracker = ${input.identity.tracker}
        WHERE session_id = ${input.sessionId} AND issue_key = ${key}
      `
    }
    const changed = restoring || named || snapshotContent(snapshot) !== snapshotContent(current)
    yield* writeUpdatedIssueLink(sql, input, key, restoring, current, snapshot)
    const link = yield* queries.readBack(input.sessionId, key)
    return { status: 'linked', link, changed } satisfies LinkedIssueUpsertOutcome
  })
}

function makeRepository(sql: SqlClient.SqlClient) {
  const queries = makeIssueLinkQueries(sql)
  const decodeLinking = decodeSqlRows(linkingSessionRowSchema, TABLE)

  const upsert = (input: LinkedIssueUpsert) =>
    Effect.gen(function* () {
      const key = linkedIssueKey(input.identity)
      const existing = (yield* queries.findRow(input.sessionId, key))[0]
      if (existing === undefined) return yield* upsertNewIssueLink(sql, queries, input, key)
      return yield* upsertExistingIssueLink(sql, queries, input, key, existing)
    })

  return LinkedIssueRepository.of({
    upsert: (input) =>
      sql.withTransaction(upsert(input)).pipe(Effect.mapError(repositoryError('link-issue'))),
    // An unlinked issue is no longer the Session's work, so its watch ends with the link.
    dismiss: (input) =>
      sql
        .withTransaction(
          Effect.gen(function* () {
            const rows = yield* sql`
              UPDATE session_issue_links SET dismissed_at = ${input.now}
              WHERE session_id = ${input.sessionId} AND issue_key = ${input.key}
                AND dismissed_at IS NULL
              RETURNING issue_key
            `
            yield* sql`
              DELETE FROM session_issue_watches
              WHERE session_id = ${input.sessionId} AND issue_key = ${input.key}
            `
            return rows.length > 0
          }),
        )
        .pipe(Effect.mapError(repositoryError('unlink-issue'))),
    listForSession: (sessionId) =>
      queries.list([sessionId]).pipe(Effect.mapError(repositoryError('list-session-issue-links'))),
    listForSessions: (sessionIds) =>
      queries.list(sessionIds).pipe(Effect.mapError(repositoryError('list-issue-links'))),
    updateSnapshot: (input) =>
      sql<{ readonly session_id: string }>`
        UPDATE session_issue_links SET snapshot_json = ${JSON.stringify(input.snapshot)}
        WHERE issue_key = ${input.key} AND dismissed_at IS NULL
          AND (snapshot_json IS NULL OR snapshot_json <> ${JSON.stringify(input.snapshot)})
        RETURNING session_id
      `.pipe(
        Effect.map((rows) => rows.map((row) => SessionId(row.session_id))),
        Effect.mapError(repositoryError('update-issue-snapshot')),
      ),
    sessionsLinking: (keys) => {
      if (keys.length === 0) return Effect.succeed({})
      return sql`
        SELECT link.issue_key, session.id AS session_id, session.title, session.project_path,
          CASE WHEN session.archived_at IS NOT NULL THEN 1 ELSE 0 END AS archived
        FROM session_issue_links AS link
        JOIN sessions AS session ON session.id = link.session_id
        WHERE link.dismissed_at IS NULL AND link.issue_key IN ${sql.in([...keys])}
        ORDER BY session.updated_at DESC, session.id ASC
      `.pipe(
        Effect.flatMap(decodeLinking),
        Effect.map(groupLinkingSessions),
        Effect.mapError(repositoryError('issue-linking-sessions')),
      )
    },
  })
}

export const SqliteLinkedIssueRepositoryLive = Layer.effect(
  LinkedIssueRepository,
  Effect.gen(function* () {
    return makeRepository(yield* SqlClient.SqlClient)
  }),
)
