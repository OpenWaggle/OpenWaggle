import { Schema } from '@shared/schema'
import { LINKED_CHANGE_REQUEST_PROVIDERS } from '@shared/schemas/linked-change-request'
import type { ChangeRequestWatch, IssueWatch } from '@shared/types/change-request-watch'
import type { LinkedChangeRequestIdentity } from '@shared/types/linked-change-request'
import * as Effect from 'effect/Effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import type {
  ChangeRequestWatchRepositoryShape,
  IssueWatchUpsertOutcome,
  StoredChangeRequestWatch,
} from '../ports/change-request-watch-repository'
import { repositoryError } from './sqlite-change-request-watch-rows'
import { ISSUE_LINK_COLUMNS, ISSUE_WATCH_SUMMARY_COLUMNS } from './sqlite-issue-watch-columns'
import { issueLinkRowSchema, linkOf } from './sqlite-linked-issue-rows'
import { decodeSqlRows, sqliteIntegerSchema } from './sqlite-row-schema'

/*
 * The Host's watches of Linked issues in `session_issue_watches` (migration 108): the issue side of
 * the Change request watch repository, which the poller reads beside the requests' watches.
 */

const TABLE = 'session_issue_watches'
/** The most issue watches one pass of the poller takes on. */
const WORKING_LIMIT = 200

const nullableString = Schema.NullOr(Schema.String)

const issueWatchRowSchema = Schema.Struct({
  ...issueLinkRowSchema.fields,
  state_json: nullableString,
  pending_json: nullableString,
  ending: nullableString,
  comment_only_wakes: sqliteIntegerSchema,
  failed_reads: sqliteIntegerSchema,
  next_read_at: sqliteIntegerSchema,
  delivering_key: nullableString,
  session_archived: sqliteIntegerSchema,
})
type IssueWatchRow = typeof issueWatchRowSchema.Type

const WATCH_COLUMNS = [
  ...ISSUE_LINK_COLUMNS.map((column) => `link.${column}`),
  ISSUE_WATCH_SUMMARY_COLUMNS,
  'watch.state_json',
  'watch.pending_json',
  'watch.ending',
  'watch.comment_only_wakes',
  'watch.failed_reads',
  'watch.next_read_at',
  'watch.delivering_key',
  'session.archived AS session_archived',
].join(', ')

const WATCH_FROM = `session_issue_watches AS watch
  JOIN session_issue_links AS link
    ON link.session_id = watch.session_id AND link.issue_key = watch.issue_key
  JOIN sessions AS session ON session.id = watch.session_id`

/** An issue's identity as a request's: the tracker is the provider, when a watch can read it. */
function identityOf(link: NonNullable<ReturnType<typeof linkOf>>) {
  const { tracker, host, owner, repository, number, url } = link.identity
  const provider = LINKED_CHANGE_REQUEST_PROVIDERS.find((candidate) => candidate === tracker)
  const identity: LinkedChangeRequestIdentity = {
    provider: provider ?? null,
    host,
    owner,
    repository,
    number,
    url,
  }
  return identity
}

function storedWatchOf(row: IssueWatchRow) {
  const link = linkOf(row)
  if (link?.watch == null) return null
  const watch: ChangeRequestWatch = {
    until: 'closed',
    startedBy: link.watch.startedBy,
    startedAt: link.watch.startedAt,
    checksRunning: false,
  }
  const stored: StoredChangeRequestWatch = {
    kind: 'issue',
    sessionId: link.sessionId,
    key: link.key,
    identity: identityOf(link),
    title: link.snapshot?.title ?? null,
    watch,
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

function storedWatches(rows: readonly IssueWatchRow[]) {
  return rows.flatMap((row) => {
    const stored = storedWatchOf(row)
    return stored ? [stored] : []
  })
}

type IssueWatchStatements = Pick<
  ChangeRequestWatchRepositoryShape,
  'upsertIssue' | 'listForSession' | 'listWorking' | 'listReading'
> & {
  readonly removeIssue: (input: {
    readonly sessionId: string
    readonly key: string
  }) => ReturnType<ChangeRequestWatchRepositoryShape['remove']>
  readonly saveIssueRead: (
    sessionId: string,
    key: string,
    progress: Parameters<ChangeRequestWatchRepositoryShape['saveRead']>[1],
  ) => ReturnType<ChangeRequestWatchRepositoryShape['saveRead']>
}

/** Saves what a read found. The summary a window shows changes once: at the first read. */
function saveIssueRead(
  sql: SqlClient.SqlClient,
  sessionId: string,
  key: string,
  progress: Parameters<ChangeRequestWatchRepositoryShape['saveRead']>[1],
) {
  return sql
    .withTransaction(
      Effect.gen(function* () {
        const before = yield* sql<{ readonly last_read_at: number | null }>`
            SELECT last_read_at FROM session_issue_watches
            WHERE session_id = ${sessionId} AND issue_key = ${key}
          `
        // A read the host refused leaves the time of the last one that reached it.
        const reached = progress.failedReads === 0
        yield* sql`
            UPDATE session_issue_watches
            SET state_json = ${progress.stateJson}, pending_json = ${progress.pendingJson},
              ending = ${progress.ending}, failed_reads = ${progress.failedReads},
              next_read_at = ${progress.nextReadAt},
              last_read_at = ${reached ? progress.now : (before[0]?.last_read_at ?? null)},
              updated_at = ${progress.now}
            WHERE session_id = ${sessionId} AND issue_key = ${key}
          `
        // The summary a window shows changes once: when the first read reaches the host.
        return before[0]?.last_read_at === null && reached
      }),
    )
    .pipe(Effect.mapError(repositoryError('save-issue-watch-read')))
}

export function makeIssueWatchStatements(sql: SqlClient.SqlClient) {
  const decodeRows = decodeSqlRows(issueWatchRowSchema, TABLE)
  const columns = sql.literal(WATCH_COLUMNS)
  const from = sql.literal(WATCH_FROM)

  const findWatch = (sessionId: string, key: string) =>
    sql`
      SELECT ${columns} FROM ${from}
      WHERE watch.session_id = ${sessionId} AND watch.issue_key = ${key}
    `.pipe(
      Effect.flatMap(decodeRows),
      Effect.map((rows) => {
        const link = rows[0] === undefined ? null : linkOf(rows[0])
        return link?.watch ?? null
      }),
    )

  const upsertIssue: IssueWatchStatements['upsertIssue'] = (input) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          const existing = yield* findWatch(input.sessionId, input.key)
          if (existing !== null) {
            return { status: 'unchanged', watch: existing } satisfies IssueWatchUpsertOutcome
          }
          const inserted = yield* sql`
            INSERT INTO session_issue_watches (
              session_id, issue_key, started_by, started_at, next_read_at, updated_at
            )
            SELECT session_id, issue_key, ${input.startedBy}, ${input.now}, ${input.now},
              ${input.now}
            FROM session_issue_links
            WHERE session_id = ${input.sessionId} AND issue_key = ${input.key}
              AND dismissed_at IS NULL
            RETURNING issue_key
          `
          if (inserted.length === 0) return null
          const watch: IssueWatch = {
            startedBy: input.startedBy,
            startedAt: input.now,
            lastReadAt: null,
          }
          return { status: 'started', watch } satisfies IssueWatchUpsertOutcome
        }),
      )
      .pipe(Effect.mapError(repositoryError('start-issue-watch')))

  const statements: IssueWatchStatements = {
    upsertIssue,
    removeIssue: (input) =>
      sql`
        DELETE FROM session_issue_watches
        WHERE session_id = ${input.sessionId} AND issue_key = ${input.key}
        RETURNING issue_key
      `.pipe(
        Effect.map((rows) => rows.length > 0),
        Effect.mapError(repositoryError('stop-issue-watch')),
      ),
    listForSession: (sessionId) =>
      sql`
        SELECT ${columns} FROM ${from}
        WHERE watch.session_id = ${sessionId}
        ORDER BY watch.started_at ASC, watch.issue_key ASC
      `.pipe(
        Effect.flatMap(decodeRows),
        Effect.map(storedWatches),
        Effect.mapError(repositoryError('list-session-issue-watches')),
      ),
    listReading: () =>
      sql`
        SELECT ${columns} FROM ${from}
        WHERE watch.ending IS NULL AND session.archived = 0
        ORDER BY watch.issue_key ASC, watch.session_id ASC
        LIMIT ${WORKING_LIMIT}
      `.pipe(
        Effect.flatMap(decodeRows),
        Effect.map(storedWatches),
        Effect.mapError(repositoryError('list-reading-issue-watches')),
      ),
    listWorking: (now) =>
      sql`
        SELECT ${columns} FROM ${from}
        LEFT JOIN (
          -- Every watch of an issue with work, so one read serves all of them.
          SELECT working.issue_key,
            MAX(working.pending_json IS NOT NULL OR working.delivering_key IS NOT NULL
              OR working.ending IS NOT NULL) AS delivers,
            MIN(working.next_read_at) AS due_at
          FROM session_issue_watches AS working
          GROUP BY working.issue_key
        ) AS work ON work.issue_key = watch.issue_key
        WHERE session.archived = 1 OR work.delivers = 1 OR work.due_at <= ${now}
        ORDER BY session.archived DESC, work.delivers DESC, work.due_at ASC,
          watch.issue_key ASC, watch.session_id ASC
        LIMIT ${WORKING_LIMIT}
      `.pipe(
        Effect.flatMap(decodeRows),
        Effect.map(storedWatches),
        Effect.mapError(repositoryError('list-working-issue-watches')),
      ),
    saveIssueRead: (sessionId, key, progress) => saveIssueRead(sql, sessionId, key, progress),
  }
  return statements
}
