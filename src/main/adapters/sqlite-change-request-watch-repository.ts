import { Schema } from '@shared/schema'
import type { ChangeRequestWatch } from '@shared/types/change-request-watch'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as SqlClient from 'effect/sql/SqlClient'
import {
  ChangeRequestWatchRepository,
  type ChangeRequestWatchRepositoryShape,
  type ChangeRequestWatchUpsertOutcome,
  type StoredChangeRequestWatch,
} from '../ports/change-request-watch-repository'
import { repositoryError, watchSummaryColumns } from './sqlite-change-request-watch-rows'
import { LINK_COLUMNS, linkOf, linkRowSchema } from './sqlite-linked-change-request-rows'
import { decodeSqlRows, sqliteIntegerSchema } from './sqlite-row-schema'
import { makeWatchWakeStatements } from './sqlite-change-request-watch-wakes'
import { makeIssueWatchStatements } from './sqlite-issue-watch-repository'

/** The Host's Change request watches in `session_change_request_watches` (migration 103). */

const TABLE = 'session_change_request_watches'
/** The most watches one pass of the poller takes on. */
const WORKING_LIMIT = 200

const nullableString = Schema.NullOr(Schema.String)

const watchRowSchema = Schema.Struct({
  ...linkRowSchema.fields,
  state_json: nullableString,
  pending_json: nullableString,
  ending: nullableString,
  comment_only_wakes: sqliteIntegerSchema,
  failed_reads: sqliteIntegerSchema,
  next_read_at: sqliteIntegerSchema,
  delivering_key: nullableString,
  session_archived: sqliteIntegerSchema,
})
type WatchRow = typeof watchRowSchema.Type

const WATCH_COLUMNS = [
  ...LINK_COLUMNS.map((column) => `link.${column}`),
  watchSummaryColumns('watch'),
  'watch.state_json',
  'watch.pending_json',
  'watch.ending',
  'watch.comment_only_wakes',
  'watch.failed_reads',
  'watch.next_read_at',
  'watch.delivering_key',
  'session.archived AS session_archived',
].join(', ')

const WATCH_FROM = `session_change_request_watches AS watch
  JOIN session_change_request_links AS link
    ON link.session_id = watch.session_id AND link.request_key = watch.request_key
  JOIN sessions AS session ON session.id = watch.session_id`

function storedWatchOf(row: WatchRow) {
  const link = linkOf(row)
  if (!link?.watch) return null
  const stored: StoredChangeRequestWatch = {
    kind: 'change-request',
    sessionId: link.sessionId,
    key: link.key,
    identity: link.identity,
    title: link.snapshot?.title ?? null,
    watch: link.watch,
    stateJson: row.state_json,
    pendingJson: row.pending_json,
    ending: row.ending,
    commentOnlyWakes: row.comment_only_wakes,
    failedReads: row.failed_reads,
    nextReadAt: row.next_read_at,
    deliveringKey: row.delivering_key,
    sessionArchived: row.session_archived === 1,
  }
  return stored
}

function storedWatches(rows: readonly WatchRow[]) {
  return rows.flatMap((row) => {
    const stored = storedWatchOf(row)
    return stored ? [stored] : []
  })
}

/** A Session's watches, oldest first (the port's `listForSession`). */
function listForSession(sql: SqlClient.SqlClient, sessionId: string) {
  return sql`
    SELECT ${sql.literal(WATCH_COLUMNS)} FROM ${sql.literal(WATCH_FROM)}
    WHERE watch.session_id = ${sessionId}
    ORDER BY watch.started_at ASC, watch.request_key ASC
  `.pipe(
    Effect.flatMap(decodeSqlRows(watchRowSchema, TABLE)),
    Effect.map(storedWatches),
    Effect.mapError(repositoryError('list-session-change-request-watches')),
  )
}

/** Every watch that still reads, whatever its next read (the port's `listReading`). */
function listReading(sql: SqlClient.SqlClient) {
  return sql`
    SELECT ${sql.literal(WATCH_COLUMNS)} FROM ${sql.literal(WATCH_FROM)}
    WHERE watch.ending IS NULL AND session.archived = 0
    ORDER BY watch.request_key ASC, watch.session_id ASC
    LIMIT ${WORKING_LIMIT}
  `.pipe(
    Effect.flatMap(decodeSqlRows(watchRowSchema, TABLE)),
    Effect.map(storedWatches),
    Effect.mapError(repositoryError('list-reading-change-request-watches')),
  )
}

/** Requests' watches and issues' together, each kind's own first, so neither starves the other. */
function merged(
  requests: readonly StoredChangeRequestWatch[],
  issues: readonly StoredChangeRequestWatch[],
) {
  return [...requests, ...issues]
}

function saveRequestRead(
  sql: SqlClient.SqlClient,
  sessionId: string,
  key: string,
  progress: Parameters<ChangeRequestWatchRepositoryShape['saveRead']>[1],
) {
  return sql
    .withTransaction(
      Effect.gen(function* () {
        const before = yield* sql<{ readonly checks_running: number }>`
          SELECT checks_running FROM session_change_request_watches
          WHERE session_id = ${sessionId} AND request_key = ${key}
        `
        const running = progress.checksRunning ? 1 : 0
        yield* sql`
          UPDATE session_change_request_watches
          SET state_json = ${progress.stateJson}, pending_json = ${progress.pendingJson},
            ending = ${progress.ending}, checks_running = ${running},
            failed_reads = ${progress.failedReads}, next_read_at = ${progress.nextReadAt},
            updated_at = ${progress.now}
          WHERE session_id = ${sessionId} AND request_key = ${key}
        `
        return before[0] !== undefined && before[0].checks_running !== running
      }),
    )
    .pipe(Effect.mapError(repositoryError('save-change-request-watch-read')))
}

function removeRequestWatch(sql: SqlClient.SqlClient, input: { sessionId: string; key: string }) {
  return sql`
    DELETE FROM session_change_request_watches
    WHERE session_id = ${input.sessionId} AND request_key = ${input.key}
    RETURNING request_key
  `.pipe(
    Effect.map((rows) => rows.length > 0),
    Effect.mapError(repositoryError('stop-change-request-watch')),
  )
}

function makeRepository(sql: SqlClient.SqlClient) {
  const issues = makeIssueWatchStatements(sql)
  const decodeRows = decodeSqlRows(watchRowSchema, TABLE)
  const columns = sql.literal(WATCH_COLUMNS)
  const from = sql.literal(WATCH_FROM)

  const findWatch = (sessionId: string, key: string) =>
    sql`
      SELECT ${columns} FROM ${from}
      WHERE watch.session_id = ${sessionId} AND watch.request_key = ${key}
    `.pipe(
      Effect.flatMap(decodeRows),
      Effect.map((rows) => storedWatches(rows)[0]?.watch ?? null),
    )

  const upsert = (input: Parameters<ChangeRequestWatchRepository['Service']['upsert']>[0]) =>
    Effect.gen(function* () {
      const existing = yield* findWatch(input.sessionId, input.key)
      if (existing?.until === input.until) {
        return { status: 'unchanged', watch: existing } satisfies ChangeRequestWatchUpsertOutcome
      }
      if (existing) {
        // A new end condition; an end the old one reached no longer holds unless the request closed.
        yield* sql`
          UPDATE session_change_request_watches
          SET until_condition = ${input.until}, updated_at = ${input.now},
            ending = CASE WHEN ending IN ('merged', 'closed') THEN ending ELSE NULL END
          WHERE session_id = ${input.sessionId} AND request_key = ${input.key}
        `
        const watch: ChangeRequestWatch = { ...existing, until: input.until }
        return { status: 'updated', watch } satisfies ChangeRequestWatchUpsertOutcome
      }
      const inserted = yield* sql`
        INSERT INTO session_change_request_watches (
          session_id, request_key, until_condition, started_by, started_at, next_read_at,
          updated_at
        )
        SELECT session_id, request_key, ${input.until}, ${input.startedBy}, ${input.now},
          ${input.now}, ${input.now}
        FROM session_change_request_links
        WHERE session_id = ${input.sessionId} AND request_key = ${input.key}
          AND dismissed_at IS NULL
        RETURNING request_key
      `
      if (inserted.length === 0) return null
      const watch: ChangeRequestWatch = {
        until: input.until,
        startedBy: input.startedBy,
        startedAt: input.now,
        checksRunning: false,
      }
      return { status: 'started', watch } satisfies ChangeRequestWatchUpsertOutcome
    })

  const listWorkingRequests = (now: number) =>
    sql`
      SELECT ${columns} FROM ${from}
      LEFT JOIN (
        -- Every watch of a request with work, so one read serves all of them.
        SELECT working.request_key,
          MAX(working.pending_json IS NOT NULL OR working.delivering_key IS NOT NULL
            OR working.ending IS NOT NULL) AS delivers,
          MIN(working.next_read_at) AS due_at
        FROM session_change_request_watches AS working
        GROUP BY working.request_key
      ) AS work ON work.request_key = watch.request_key
      WHERE session.archived = 1 OR work.delivers = 1 OR work.due_at <= ${now}
      -- What is due first, so the limit never leaves the same requests out on every pass.
      ORDER BY session.archived DESC, work.delivers DESC, work.due_at ASC,
        watch.request_key ASC, watch.session_id ASC
      LIMIT ${WORKING_LIMIT}
    `.pipe(
      Effect.flatMap(decodeRows),
      Effect.map(storedWatches),
      Effect.mapError(repositoryError('list-working-change-request-watches')),
    )

  return ChangeRequestWatchRepository.of({
    upsert: (input) =>
      sql
        .withTransaction(upsert(input))
        .pipe(Effect.mapError(repositoryError('start-change-request-watch'))),
    upsertIssue: issues.upsertIssue,
    remove: (input) =>
      input.kind === 'issue' ? issues.removeIssue(input) : removeRequestWatch(sql, input),
    listForSession: (sessionId) =>
      Effect.zipWith(listForSession(sql, sessionId), issues.listForSession(sessionId), merged),
    listWorking: (now) => Effect.zipWith(listWorkingRequests(now), issues.listWorking(now), merged),
    listReading: () => Effect.zipWith(listReading(sql), issues.listReading(), merged),
    saveRead: (address, progress) =>
      address.kind === 'issue'
        ? issues.saveIssueRead(address.sessionId, address.key, progress)
        : saveRequestRead(sql, address.sessionId, address.key, progress),
    ...makeWatchWakeStatements(sql),
  })
}

export const SqliteChangeRequestWatchRepositoryLive = Layer.effect(
  ChangeRequestWatchRepository,
  Effect.gen(function* () {
    return makeRepository(yield* SqlClient.SqlClient)
  }),
)
