import { Schema } from '@shared/schema'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as SqlClient from 'effect/sql/SqlClient'
import {
  ChangeRequestReviewDraftRepository,
  type ReviewDraftCommentWrite,
  type ReviewDraftCommentWriteOutcome,
  type ReviewDraftRequest,
  type StoredReviewDraft,
} from '../ports/change-request-review-draft-repository'
import { repositoryError } from './sqlite-change-request-watch-rows'
import { decodeSqlRows, sqliteIntegerSchema } from './sqlite-row-schema'

/** Review drafts in `change_request_review_drafts` and their comments (migration 105). */

const draftRowSchema = Schema.Struct({
  request_key: Schema.String,
  body: Schema.String,
  updated_at: sqliteIntegerSchema,
})

const commentRowSchema = Schema.Struct({
  id: Schema.String,
  path: Schema.String,
  line: sqliteIntegerSchema,
  side: Schema.Literals(['left', 'right']),
  start_line: Schema.NullOr(sqliteIntegerSchema),
  body: Schema.String,
  head_commit: Schema.String,
  created_at: sqliteIntegerSchema,
  updated_at: sqliteIntegerSchema,
})

const decodeDrafts = decodeSqlRows(draftRowSchema, 'change_request_review_drafts')
const decodeComments = decodeSqlRows(commentRowSchema, 'change_request_review_draft_comments')

type Sql = SqlClient.SqlClient

const readDraft = (sql: Sql, key: string) =>
  Effect.gen(function* () {
    const [draft] = yield* sql`
      SELECT request_key, body, updated_at FROM change_request_review_drafts
      WHERE request_key = ${key}
    `.pipe(Effect.flatMap(decodeDrafts))
    if (draft === undefined) return null
    const comments = yield* sql`
      SELECT id, path, line, side, start_line, body, head_commit, created_at, updated_at
      FROM change_request_review_draft_comments
      WHERE request_key = ${key}
      ORDER BY created_at ASC, rowid ASC
    `.pipe(Effect.flatMap(decodeComments))
    const stored: StoredReviewDraft = {
      key: draft.request_key,
      body: draft.body,
      updatedAt: draft.updated_at,
      comments: comments.map((row) => ({
        id: row.id,
        path: row.path,
        line: row.line,
        side: row.side,
        startLine: row.start_line,
        body: row.body,
        headCommit: row.head_commit,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      })),
    }
    return stored
  })

/** Writes the draft's row, with `body` when one is given; keeps the body it has otherwise. */
const writeDraft = (sql: Sql, request: ReviewDraftRequest, now: number, body: string | null) => {
  const { provider, host, owner, repository } = request.repository
  return sql`
    INSERT INTO change_request_review_drafts (
      request_key, provider, host, owner, repository, number, body, updated_at
    ) VALUES (${request.key}, ${provider}, ${host}, ${owner}, ${repository}, ${request.number},
      ${body ?? ''}, ${now})
    ON CONFLICT (request_key) DO UPDATE SET
      body = COALESCE(${body}, body), updated_at = excluded.updated_at
  `
}

/**
 * Drops the drafts past `maxDrafts` other than `key`'s, touched longest ago first, with their
 * comments. Only a write that starts a draft passes the cap, so it drops one; at most 500 rows are
 * sorted, so no index is needed.
 */
const dropOldestDrafts = (sql: Sql, key: string, maxDrafts: number) =>
  Effect.gen(function* () {
    const oldest = sql`
      SELECT request_key FROM change_request_review_drafts WHERE request_key != ${key}
      ORDER BY updated_at DESC, rowid DESC LIMIT -1 OFFSET ${Math.max(0, maxDrafts - 1)}
    `
    yield* sql`DELETE FROM change_request_review_draft_comments WHERE request_key IN (${oldest})`
    yield* sql`DELETE FROM change_request_review_drafts WHERE request_key IN (${oldest})`
  })

const touchDraft = (sql: Sql, key: string, now: number) =>
  sql`UPDATE change_request_review_drafts SET updated_at = ${now} WHERE request_key = ${key}`

/** A draft with no body and no comments is not kept. */
const dropIfEmpty = (sql: Sql, key: string) =>
  sql`
    DELETE FROM change_request_review_drafts
    WHERE request_key = ${key} AND body = ''
      AND NOT EXISTS (
        SELECT 1 FROM change_request_review_draft_comments WHERE request_key = ${key}
      )
  `

const replaceComment = (sql: Sql, input: ReviewDraftCommentWrite) =>
  Effect.gen(function* () {
    const replaced = yield* sql`
      UPDATE change_request_review_draft_comments
      SET path = ${input.path}, line = ${input.line}, side = ${input.side},
        start_line = ${input.startLine}, body = ${input.body}, head_commit = ${input.headCommit},
        updated_at = ${input.now}
      WHERE id = ${input.id} AND request_key = ${input.request.key}
      RETURNING id
    `
    if (replaced.length === 0) return 'unknown-comment' as const
    yield* touchDraft(sql, input.request.key, input.now)
    return 'written' as const
  })

const addComment = (sql: Sql, input: ReviewDraftCommentWrite) =>
  Effect.gen(function* () {
    const [counted] = yield* sql<{ readonly count: number }>`
      SELECT COUNT(*) AS count FROM change_request_review_draft_comments
      WHERE request_key = ${input.request.key}
    `
    if ((counted?.count ?? 0) >= input.maxComments) return 'too-many-comments' as const
    yield* writeDraft(sql, input.request, input.now, null)
    yield* dropOldestDrafts(sql, input.request.key, input.maxDrafts)
    yield* sql`
      INSERT INTO change_request_review_draft_comments (
        id, request_key, path, line, side, start_line, body, head_commit, created_at, updated_at
      ) VALUES (${input.id}, ${input.request.key}, ${input.path}, ${input.line}, ${input.side},
        ${input.startLine}, ${input.body}, ${input.headCommit}, ${input.now}, ${input.now})
    `
    return 'written' as const
  })

const saveComment = (sql: Sql, input: ReviewDraftCommentWrite) =>
  Effect.gen(function* () {
    const written = input.replace
      ? yield* replaceComment(sql, input)
      : yield* addComment(sql, input)
    if (written !== 'written') return { status: written } satisfies ReviewDraftCommentWriteOutcome
    const draft = yield* readDraft(sql, input.request.key)
    const outcome: ReviewDraftCommentWriteOutcome =
      draft === null ? { status: 'unknown-comment' } : { status: 'saved', draft }
    return outcome
  })

function makeRepository(sql: Sql) {
  return ChangeRequestReviewDraftRepository.of({
    read: (key) => readDraft(sql, key).pipe(Effect.mapError(repositoryError('read-review-draft'))),
    saveComment: (input) =>
      sql
        .withTransaction(saveComment(sql, input))
        .pipe(Effect.mapError(repositoryError('save-review-draft-comment'))),
    deleteComment: ({ key, id, now }) =>
      sql
        .withTransaction(
          Effect.gen(function* () {
            const deleted = yield* sql`
              DELETE FROM change_request_review_draft_comments
              WHERE id = ${id} AND request_key = ${key}
              RETURNING id
            `
            if (deleted.length > 0) yield* touchDraft(sql, key, now)
            yield* dropIfEmpty(sql, key)
            return yield* readDraft(sql, key)
          }),
        )
        .pipe(Effect.mapError(repositoryError('delete-review-draft-comment'))),
    setBody: ({ request, body, now, maxDrafts }) =>
      sql
        .withTransaction(
          Effect.gen(function* () {
            yield* writeDraft(sql, request, now, body)
            yield* dropIfEmpty(sql, request.key)
            if (body !== '') yield* dropOldestDrafts(sql, request.key, maxDrafts)
            return yield* readDraft(sql, request.key)
          }),
        )
        .pipe(Effect.mapError(repositoryError('set-review-draft-body'))),
    clear: (key) =>
      sql
        .withTransaction(
          Effect.gen(function* () {
            // Foreign keys cascade too; this holds on a connection that has them off.
            yield* sql`DELETE FROM change_request_review_draft_comments WHERE request_key = ${key}`
            yield* sql`DELETE FROM change_request_review_drafts WHERE request_key = ${key}`
          }),
        )
        .pipe(Effect.mapError(repositoryError('clear-review-draft'))),
    removeSubmitted: ({ key, comments, body }) =>
      sql
        .withTransaction(
          Effect.gen(function* () {
            // A comment edited since it was read has a new body or time, so it stays.
            for (const comment of comments) {
              yield* sql`
                DELETE FROM change_request_review_draft_comments
                WHERE request_key = ${key} AND id = ${comment.id} AND body = ${comment.body}
                  AND updated_at = ${comment.updatedAt}
              `
            }
            if (body !== null) {
              yield* sql`
                UPDATE change_request_review_drafts SET body = ''
                WHERE request_key = ${key} AND body = ${body}
              `
            }
            yield* dropIfEmpty(sql, key)
          }),
        )
        .pipe(Effect.mapError(repositoryError('remove-submitted-review-draft'))),
  })
}

export const SqliteChangeRequestReviewDraftRepositoryLive = Layer.effect(
  ChangeRequestReviewDraftRepository,
  Effect.gen(function* () {
    return makeRepository(yield* SqlClient.SqlClient)
  }),
)
