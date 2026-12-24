import { SessionId } from '@shared/types/brand'
import { LINKED_CHANGE_REQUEST_SUMMARY_MAX_SESSIONS } from '@shared/schemas/linked-change-request'
import {
  type LinkedChangeRequestSnapshot,
  MAX_SESSION_CHANGE_REQUEST_LINKS,
} from '@shared/types/linked-change-request'
import { linkedChangeRequestKey } from '@shared/utils/change-request-url'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as SqlClient from 'effect/sql/SqlClient'
import { SessionControlRepositoryError } from '../errors'
import {
  LinkedChangeRequestRepository,
  type LinkedChangeRequestUpsert,
  type LinkedChangeRequestUpsertOutcome,
} from '../ports/linked-change-request-repository'
import {
  LINK_WITH_WATCH,
  LINK_WITH_WATCH_COLUMNS,
  linkOf,
  linkRowSchema,
  linksOf,
  patchedSnapshot,
  snapshotContent,
  snapshotJson,
  storedSnapshot,
  TABLE,
} from './sqlite-linked-change-request-rows'
import { sessionsLinking } from './sqlite-change-request-linking-sessions'
import { decodeSqlRows } from './sqlite-row-schema'

/** How old a link's `readAt` gets before an unchanged read writes it again. */
const READ_AT_REWRITE_MS = 5 * 60_000

/**
 * Whether a read's snapshot is written over the stored one. A branch lookup reads on every status
 * poll, so an unchanged read rewrites only a `readAt` that has grown old.
 */
function snapshotNeedsWrite(
  current: LinkedChangeRequestSnapshot | null,
  snapshot: LinkedChangeRequestSnapshot | null,
) {
  if (snapshotContent(snapshot) !== snapshotContent(current)) return true
  if (snapshot === null || current === null) return false
  return snapshot.readAt - current.readAt >= READ_AT_REWRITE_MS
}

function repositoryError(operation: string) {
  return (cause: unknown) => new SessionControlRepositoryError({ operation, cause })
}

/** The single-link reads and writes an upsert is made of. */
function linkStatements(sql: SqlClient.SqlClient) {
  const decodeRows = decodeSqlRows(linkRowSchema, TABLE)
  const columns = sql.literal(LINK_WITH_WATCH_COLUMNS)
  const from = sql.literal(LINK_WITH_WATCH)
  const findRow = (sessionId: string, key: string) =>
    sql`
      SELECT ${columns} FROM ${from}
      WHERE link.session_id = ${sessionId} AND link.request_key = ${key}
    `.pipe(Effect.flatMap(decodeRows))
  return {
    decodeRows,
    columns,
    from,
    findRow,
    activeCount: (sessionId: string) =>
      sql<{ readonly count: number }>`
        SELECT COUNT(*) AS count FROM session_change_request_links
        WHERE session_id = ${sessionId} AND dismissed_at IS NULL
      `.pipe(Effect.map((rows) => rows[0]?.count ?? 0)),
    sessionExists: (sessionId: string) =>
      sql<{ readonly found: number }>`
        SELECT EXISTS (SELECT 1 FROM sessions WHERE id = ${sessionId}) AS found
      `.pipe(Effect.map((rows) => rows[0]?.found === 1)),
    insert: (input: LinkedChangeRequestUpsert, key: string) => {
      const { identity } = input
      const snapshot = patchedSnapshot(null, input.snapshot, input.now)
      return sql`
        INSERT INTO session_change_request_links (
          session_id, request_key, provider, host, owner, repository, number, url, source,
          linked_at, dismissed_at, snapshot_json
        ) VALUES (
          ${input.sessionId}, ${key}, ${identity.provider}, ${identity.host}, ${identity.owner},
          ${identity.repository}, ${identity.number}, ${identity.url}, ${input.source},
          ${input.now}, ${null}, ${snapshotJson(snapshot)}
        )
      `
    },
    readBack: (sessionId: string, key: string) =>
      findRow(sessionId, key).pipe(
        Effect.flatMap((rows) => {
          const link = rows[0] ? linkOf(rows[0]) : null
          return link
            ? Effect.succeed(link)
            : Effect.fail(new Error(`The link ${key} of ${sessionId} could not be read back.`))
        }),
      ),
  }
}

type LinkStatements = ReturnType<typeof linkStatements>

function insertNewLink(statements: LinkStatements, input: LinkedChangeRequestUpsert, key: string) {
  return Effect.gen(function* () {
    if (!(yield* statements.sessionExists(input.sessionId))) {
      return { status: 'session-not-found' } satisfies LinkedChangeRequestUpsertOutcome
    }
    if ((yield* statements.activeCount(input.sessionId)) >= MAX_SESSION_CHANGE_REQUEST_LINKS) {
      return { status: 'limit-reached' } satisfies LinkedChangeRequestUpsertOutcome
    }
    yield* statements.insert(input, key)
    const link = yield* statements.readBack(input.sessionId, key)
    return { status: 'linked', link, changed: true } satisfies LinkedChangeRequestUpsertOutcome
  })
}

function upsertLink(
  sql: SqlClient.SqlClient,
  statements: LinkStatements,
  input: LinkedChangeRequestUpsert,
) {
  return Effect.gen(function* () {
    const key = linkedChangeRequestKey(input.identity)
    const existing = (yield* statements.findRow(input.sessionId, key))[0]
    if (existing === undefined) return yield* insertNewLink(statements, input, key)
    const stored = storedSnapshot(existing)
    const current = stored.ok ? stored.snapshot : null
    const snapshot = patchedSnapshot(current, input.snapshot, input.now)
    const restoring = existing.dismissed_at !== null
    // The person removed it; only a source that acts for someone brings it back.
    if (restoring && input.source === 'branch') {
      return { status: 'dismissed' } satisfies LinkedChangeRequestUpsertOutcome
    }
    const full =
      (yield* statements.activeCount(input.sessionId)) >= MAX_SESSION_CHANGE_REQUEST_LINKS
    if (restoring && full) {
      return { status: 'limit-reached' } satisfies LinkedChangeRequestUpsertOutcome
    }
    // A link made before its host was known as a provider's learns the provider from a later one.
    const named = existing.provider === null && input.identity.provider !== null
    if (named) {
      yield* sql`
        UPDATE session_change_request_links SET provider = ${input.identity.provider}
        WHERE session_id = ${input.sessionId} AND request_key = ${key}
      `
    }
    // A read that found nothing new still records when it read; only new content tells windows.
    const changed = restoring || named || snapshotContent(snapshot) !== snapshotContent(current)
    if (restoring) {
      yield* sql`
        UPDATE session_change_request_links
        SET dismissed_at = NULL, source = ${input.source}, linked_at = ${input.now},
          snapshot_json = ${snapshotJson(snapshot)}
        WHERE session_id = ${input.sessionId} AND request_key = ${key}
      `
    }
    if (!restoring && snapshotNeedsWrite(current, snapshot)) {
      yield* sql`
        UPDATE session_change_request_links SET snapshot_json = ${snapshotJson(snapshot)}
        WHERE session_id = ${input.sessionId} AND request_key = ${key}
      `
    }
    const link = yield* statements.readBack(input.sessionId, key)
    return { status: 'linked', link, changed } satisfies LinkedChangeRequestUpsertOutcome
  })
}

function listLinks(sql: SqlClient.SqlClient, statements: LinkStatements) {
  const { columns, decodeRows, from } = statements
  return (sessionIds: readonly string[] | null) =>
    (sessionIds === null
      ? sql`
          WITH recent AS (
            SELECT link.session_id, session.updated_at
            FROM session_change_request_links AS link
            JOIN sessions AS session ON session.id = link.session_id
            WHERE link.dismissed_at IS NULL
            GROUP BY link.session_id
            ORDER BY session.updated_at DESC, link.session_id ASC
            LIMIT ${LINKED_CHANGE_REQUEST_SUMMARY_MAX_SESSIONS + 1}
          )
          SELECT ${columns} FROM ${from}
          JOIN recent ON recent.session_id = link.session_id
          WHERE link.dismissed_at IS NULL
          ORDER BY recent.updated_at DESC, link.session_id ASC, link.linked_at ASC,
            link.request_key ASC
        `
      : sql`
          SELECT ${columns} FROM ${from}
          WHERE link.dismissed_at IS NULL AND link.session_id IN ${sql.in([...sessionIds])}
          ORDER BY link.session_id ASC, link.linked_at ASC, link.request_key ASC
        `
    ).pipe(Effect.flatMap(decodeRows), Effect.map(linksOf))
}

function makeRepository(sql: SqlClient.SqlClient) {
  const statements = linkStatements(sql)
  const list = listLinks(sql, statements)
  return LinkedChangeRequestRepository.of({
    upsert: (input) =>
      sql
        .withTransaction(upsertLink(sql, statements, input))
        .pipe(Effect.mapError(repositoryError('link-change-request'))),
    // An unlinked request is no longer the Session's work, so its watch ends with the link.
    dismiss: (input) =>
      sql
        .withTransaction(
          Effect.gen(function* () {
            const rows = yield* sql`
              UPDATE session_change_request_links SET dismissed_at = ${input.now}
              WHERE session_id = ${input.sessionId} AND request_key = ${input.key}
                AND dismissed_at IS NULL
              RETURNING request_key
            `
            yield* sql`
              DELETE FROM session_change_request_watches
              WHERE session_id = ${input.sessionId} AND request_key = ${input.key}
            `
            return rows.length > 0
          }),
        )
        .pipe(Effect.mapError(repositoryError('unlink-change-request'))),
    listForSession: (sessionId) =>
      list([sessionId]).pipe(Effect.mapError(repositoryError('list-session-change-request-links'))),
    listForSessions: (sessionIds) =>
      list(sessionIds).pipe(Effect.mapError(repositoryError('list-change-request-links'))),
    updateSnapshot: (input) =>
      sql<{ readonly session_id: string }>`
        UPDATE session_change_request_links SET snapshot_json = ${JSON.stringify(input.snapshot)}
        WHERE request_key = ${input.key} AND dismissed_at IS NULL
          AND (snapshot_json IS NULL OR snapshot_json <> ${JSON.stringify(input.snapshot)})
        RETURNING session_id
      `.pipe(
        Effect.map((rows) => rows.map((row) => SessionId(row.session_id))),
        Effect.mapError(repositoryError('update-change-request-snapshot')),
      ),
    sessionsLinking: (keys) =>
      sessionsLinking(sql, keys).pipe(
        Effect.mapError(repositoryError('change-request-linking-sessions')),
      ),
    sessionsInWorktree: (workingPath) =>
      sql<{ readonly session_id: string }>`
        SELECT binding.session_id FROM session_workspace_bindings AS binding
        JOIN workspace_resources AS workspace ON workspace.id = binding.workspace_id
        WHERE workspace.kind = ${'managed-worktree'} AND workspace.working_path = ${workingPath}
        ORDER BY binding.session_id ASC
      `.pipe(
        Effect.map((rows) => rows.map((row) => SessionId(row.session_id))),
        Effect.mapError(repositoryError('change-request-link-worktree-sessions')),
      ),
  })
}

export const SqliteLinkedChangeRequestRepositoryLive = Layer.effect(
  LinkedChangeRequestRepository,
  Effect.gen(function* () {
    return makeRepository(yield* SqlClient.SqlClient)
  }),
)
