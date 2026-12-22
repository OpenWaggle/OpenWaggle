import type * as SqlClient from 'effect/sql/SqlClient'
import { parseJsonUnknown } from '@shared/schema'
import { isObjectValue } from '@shared/utils/object-shape'
import * as Effect from 'effect/Effect'
import { removeStagedAttachmentFile } from '../utils/attachment-temp-directory'
import { monotonicNowMs } from '../utils/monotonic-clock'
import { retainedFollowUpEditAttachmentIds } from './sqlite-follow-up-edit-holds'

interface AttachmentIntentRow {
  readonly intent_json: string
}

interface StagedIdRow {
  readonly id: string
}

const LIVE_RUN_STATUSES = ['starting', 'active', 'stopping'] as const

function removeStagedFiles(rows: readonly StagedIdRow[]) {
  if (rows.length === 0) return Effect.void
  return Effect.promise(() =>
    Promise.all(rows.map((row) => removeStagedAttachmentFile(row.id))),
  ).pipe(Effect.asVoid)
}

export function cleanupExpiredAttachments(sql: SqlClient.SqlClient, now: number) {
  return Effect.gen(function* () {
    const expired = yield* sql<StagedIdRow>`
      SELECT id FROM session_prepared_attachments
      WHERE kind = 'file' AND source_base64 = '' AND expires_at IS NOT NULL AND expires_at <= ${now}
    `
    yield* sql`DELETE FROM session_prepared_attachments WHERE expires_at IS NOT NULL AND expires_at <= ${now}`
    yield* removeStagedFiles(expired)
  })
}

export function discardUnboundAttachments(
  sql: SqlClient.SqlClient,
  input: { readonly attachmentIds: readonly string[]; readonly ownerCallerId: string },
) {
  if (input.attachmentIds.length === 0) return Effect.void
  return Effect.gen(function* () {
    const staged = yield* sql<StagedIdRow>`
      SELECT id FROM session_prepared_attachments
      WHERE id IN ${sql.in(input.attachmentIds)} AND owner_caller_id = ${input.ownerCallerId}
        AND session_id IS NULL AND kind = 'file' AND source_base64 = ''
    `
    yield* sql`
      DELETE FROM session_prepared_attachments WHERE id IN ${sql.in(input.attachmentIds)}
        AND owner_caller_id = ${input.ownerCallerId} AND session_id IS NULL
    `
    yield* removeStagedFiles(staged)
  })
}

export function cleanupUnreferencedSessionAttachments(sql: SqlClient.SqlClient, sessionId: string) {
  return Effect.gen(function* () {
    const removedStaged = yield* sql.withTransaction(
      Effect.gen(function* () {
        const intentReferenced = yield* referencedSessionAttachmentIds(sql, sessionId)
        const retained = yield* retainedFollowUpEditAttachmentIds(sql, sessionId, monotonicNowMs())
        const referenced = new Set([...intentReferenced, ...retained])
        if (referenced.size === 0) {
          const staged = yield* sql<StagedIdRow>`
            SELECT id FROM session_prepared_attachments
            WHERE session_id = ${sessionId} AND kind = 'file' AND source_base64 = ''
          `
          yield* sql`DELETE FROM session_prepared_attachments WHERE session_id = ${sessionId}`
          return staged
        }
        const staged = yield* sql<StagedIdRow>`
          SELECT id FROM session_prepared_attachments
          WHERE session_id = ${sessionId} AND kind = 'file' AND source_base64 = ''
            AND id NOT IN ${sql.in([...referenced])}
        `
        yield* sql`DELETE FROM session_prepared_attachments WHERE session_id = ${sessionId} AND id NOT IN ${sql.in([...referenced])}`
        return staged
      }),
    )
    yield* removeStagedFiles(removedStaged)
  })
}

export function releaseSessionAttachments(
  sql: SqlClient.SqlClient,
  input: {
    readonly attachmentIds: readonly string[]
    readonly sessionId: string
    readonly ownerCallerId: string
  },
) {
  if (input.attachmentIds.length === 0) return Effect.void
  return Effect.gen(function* () {
    const staged = yield* sql<StagedIdRow>`
      SELECT id FROM session_prepared_attachments
      WHERE id IN ${sql.in(input.attachmentIds)} AND session_id = ${input.sessionId}
        AND owner_caller_id = ${input.ownerCallerId} AND kind = 'file' AND source_base64 = ''
    `
    yield* sql`
      DELETE FROM session_prepared_attachments WHERE id IN ${sql.in(input.attachmentIds)}
        AND session_id = ${input.sessionId} AND owner_caller_id = ${input.ownerCallerId}
    `
    yield* removeStagedFiles(staged)
  })
}

function attachmentIdsOf(intentJson: string) {
  const intent = parseJsonUnknown(intentJson)
  if (!isObjectValue(intent) || !('attachmentIds' in intent)) {
    throw new Error('A retained Session intent has no attachment capability list.')
  }
  const { attachmentIds } = intent
  if (!Array.isArray(attachmentIds) || !attachmentIds.every((id) => typeof id === 'string')) {
    throw new Error('A retained Session intent has an invalid attachment capability list.')
  }
  return attachmentIds
}

function attachmentIdsOfRows(rows: readonly AttachmentIntentRow[]) {
  return Effect.try({
    try: () => new Set(rows.flatMap((row) => attachmentIdsOf(row.intent_json))),
    catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
  })
}

/**
 * Attachment capabilities a Session still needs: those of its live Run, its queued Follow-ups,
 * and every steer queued into a live Run. A queued steer keeps its attachments while its Run is
 * live, so a stopped Run can return it to the Follow-up queue intact.
 */
export function referencedSessionAttachmentIds(sql: SqlClient.SqlClient, sessionId: string) {
  return sql<AttachmentIntentRow>`
    SELECT intent_json FROM session_runs WHERE session_id = ${sessionId}
      AND status IN ${sql.in([...LIVE_RUN_STATUSES])} AND intent_json IS NOT NULL
    UNION ALL SELECT intent_json FROM session_follow_ups WHERE session_id = ${sessionId}
    UNION ALL SELECT json_extract(operation.request_json, '$.input') AS intent_json
    FROM session_operations AS operation
    JOIN session_runs AS run
      ON run.id = json_extract(operation.outcome_json, '$.runId')
      AND run.session_id = operation.target_scope
    WHERE operation.target_scope = ${sessionId}
      AND operation.operation = ${'steer'}
      AND operation.status = ${'completed'}
      AND json_extract(operation.outcome_json, '$.effect') = ${'steered-run'}
      AND run.status IN ${sql.in([...LIVE_RUN_STATUSES])}
  `.pipe(Effect.flatMap(attachmentIdsOfRows))
}

/**
 * Release the attachments of a settled Run's steers that nothing references any more: the ones Pi
 * incorporated. A steer the Run returned to the queue keeps them through its Follow-up. Call it in
 * the settlement transaction, after the Run left its live statuses. Only the Run's own steer
 * capabilities are considered, so attachments another command bound but has not stored yet are
 * never touched.
 */
export function releaseDeliveredSteerAttachments(
  sql: SqlClient.SqlClient,
  input: { readonly sessionId: string; readonly runId: string },
) {
  return Effect.gen(function* () {
    const steerRows = yield* sql<AttachmentIntentRow>`
      SELECT json_extract(request_json, '$.input') AS intent_json
      FROM session_operations
      WHERE target_scope = ${input.sessionId}
        AND operation = ${'steer'}
        AND status = ${'completed'}
        AND json_extract(outcome_json, '$.effect') = ${'steered-run'}
        AND json_extract(outcome_json, '$.runId') = ${input.runId}
    `
    const steerAttachmentIds = yield* attachmentIdsOfRows(steerRows)
    if (steerAttachmentIds.size === 0) return
    const referenced = yield* referencedSessionAttachmentIds(sql, input.sessionId)
    const released = [...steerAttachmentIds].filter((id) => !referenced.has(id))
    if (released.length === 0) return
    const staged = yield* sql<StagedIdRow>`
      SELECT id FROM session_prepared_attachments
      WHERE session_id = ${input.sessionId} AND id IN ${sql.in(released)}
        AND kind = 'file' AND source_base64 = ''
    `
    yield* sql`
      DELETE FROM session_prepared_attachments
      WHERE session_id = ${input.sessionId} AND id IN ${sql.in(released)}
    `
    yield* removeStagedFiles(staged)
  })
}
