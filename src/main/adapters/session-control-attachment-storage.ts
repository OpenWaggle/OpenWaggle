import { createHash } from 'node:crypto'
import type * as SqlClient from 'effect/sql/SqlClient'
import type { AttachmentKind, AttachmentOrigin } from '@shared/types/agent'
import * as Effect from 'effect/Effect'
import type { SessionControlAttachmentServiceShape } from '../ports/session-control-attachment-service'
import {
  type PreparedAttachmentSnapshot,
  prepareAttachmentFiles,
  toPublicPreparedAttachment,
} from '../utils/attachment-preparation'
import {
  browserAttachmentMetadataJson,
  parseBrowserAttachmentMetadata,
} from '../utils/browser-attachment-metadata'
import { monotonicNowMs } from '../utils/monotonic-clock'
import { referencedSessionAttachmentIds } from './session-control-attachment-references'
import { withChatFolderCopies } from './session-control-chat-attachment-copies'
import type { AttachmentStoragePolicy } from './session-control-attachment-service'
import { retainedFollowUpEditAttachmentIds } from './sqlite-follow-up-edit-holds'

interface PreparedAttachmentRow {
  readonly id: string
  readonly kind: AttachmentKind
  readonly origin: AttachmentOrigin
  readonly name: string
  readonly real_path: string
  readonly mime_type: string
  readonly size_bytes: number
  readonly source_base64: string
  readonly extracted_text: string
  readonly browser_preview_json: string | null
}

interface StoredBytesRow {
  readonly bytes: number
}

/**
 * What a caller reads when the quotas below refuse an attachment: the desktop app, the CLI or a
 * Hive Session, so they name no drafts. Each promise holds: removing an attachment deletes its
 * unsent row (`discardUnbound`), sending binds it so the caller quota stops counting it (the
 * global one still counts it), and an unsent row expires `unboundTtlMs` (24 hours) after it was
 * added.
 */
const CALLER_QUOTA_REACHED =
  'Unsent attachments have used up their space. Remove or send some to make room. OpenWaggle also clears an unsent attachment 24 hours after it was added.'
const GLOBAL_QUOTA_REACHED =
  'OpenWaggle is holding as many attachments as it can. Remove some unsent ones to make room. OpenWaggle also clears an unsent attachment 24 hours after it was added.'

function cleanupExpiredAttachments(sql: SqlClient.SqlClient, now: number) {
  return sql`DELETE FROM session_prepared_attachments WHERE expires_at IS NOT NULL AND expires_at <= ${now}`
}

/**
 * Fails when the stored attachments plus `additionalBytes` pass a quota. After an insert the new
 * rows are already counted (`additionalBytes` 0); before a large upload they are not.
 */
function assertStorageQuota(
  sql: SqlClient.SqlClient,
  ownerCallerId: string,
  policy: AttachmentStoragePolicy,
  additionalBytes = 0,
) {
  return Effect.gen(function* () {
    const global =
      yield* sql<StoredBytesRow>`SELECT COALESCE(SUM(LENGTH(source_base64) + COALESCE(LENGTH(CAST(browser_preview_json AS BLOB)), 0) + CASE WHEN origin = 'browser-preview' THEN LENGTH(CAST(extracted_text AS BLOB)) ELSE 0 END), 0) AS bytes FROM session_prepared_attachments`
    if ((global[0]?.bytes ?? 0) + additionalBytes > policy.maxStoredBytesGlobal) {
      return yield* Effect.fail(new Error(GLOBAL_QUOTA_REACHED))
    }
    const owner = yield* sql<StoredBytesRow>`
      SELECT COALESCE(SUM(LENGTH(source_base64) + COALESCE(LENGTH(CAST(browser_preview_json AS BLOB)), 0) + CASE WHEN origin = 'browser-preview' THEN LENGTH(CAST(extracted_text AS BLOB)) ELSE 0 END), 0) AS bytes FROM session_prepared_attachments
      WHERE owner_caller_id = ${ownerCallerId} AND session_id IS NULL
    `
    if ((owner[0]?.bytes ?? 0) + additionalBytes > policy.maxUnboundBytesPerOwner) {
      return yield* Effect.fail(new Error(CALLER_QUOTA_REACHED))
    }
  })
}

function assertCapacity(
  sql: SqlClient.SqlClient,
  policy: AttachmentStoragePolicy,
  input: Parameters<SessionControlAttachmentServiceShape['assertCapacity']>[0],
) {
  return Effect.gen(function* () {
    yield* cleanupExpiredAttachments(sql, Date.now())
    yield* assertStorageQuota(sql, input.ownerCallerId, policy, input.additionalBytes)
  })
}

function discardUnbound(
  sql: SqlClient.SqlClient,
  input: Parameters<SessionControlAttachmentServiceShape['discardUnbound']>[0],
) {
  if (input.attachmentIds.length === 0) return Effect.void
  return sql`
    DELETE FROM session_prepared_attachments WHERE id IN ${sql.in(input.attachmentIds)}
      AND owner_caller_id = ${input.ownerCallerId} AND session_id IS NULL
  `.pipe(Effect.asVoid)
}

function stableAttachmentId(input: {
  readonly ownerCallerId: string
  readonly requestId: string
  readonly index: number
  readonly attachment: PreparedAttachmentSnapshot
}) {
  return `attachment-${createHash('sha256')
    .update('openwaggle-prepared-attachment-v1\0')
    .update(input.ownerCallerId)
    .update('\0')
    .update(input.requestId)
    .update('\0')
    .update(String(input.index))
    .update('\0')
    .update(input.attachment.origin ?? 'user-file')
    .update('\0')
    .update(input.attachment.path)
    .update('\0')
    .update(input.attachment.mimeType)
    .update('\0')
    .update(input.attachment.immutableSourceBase64)
    .update(
      input.attachment.origin === 'browser-preview'
        ? `\0${browserAttachmentMetadataJson(input.attachment.browserPreview) ?? ''}\0${input.attachment.extractedText}`
        : '',
    )
    .digest('hex')}`
}

function attachmentFromRow(row: PreparedAttachmentRow) {
  return {
    id: row.id,
    kind: row.kind,
    origin: row.origin,
    name: row.name,
    path: row.real_path,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    contentSha256: createHash('sha256').update(row.source_base64, 'base64').digest('hex'),
    extractedText: row.extracted_text,
    ...(row.browser_preview_json === null
      ? {}
      : { browserPreview: parseBrowserAttachmentMetadata(row.browser_preview_json) }),
  }
}

function bindAttachments(
  sql: SqlClient.SqlClient,
  input: Parameters<SessionControlAttachmentServiceShape['bind']>[0],
) {
  if (input.attachmentIds.length === 0) return Effect.void
  return sql.withTransaction(
    Effect.gen(function* () {
      const now = Date.now()
      yield* cleanupExpiredAttachments(sql, now)
      const selected = yield* sql<{ readonly id: string; readonly session_id: string | null }>`
      SELECT id, session_id FROM session_prepared_attachments
      WHERE id IN ${sql.in(input.attachmentIds)} AND owner_caller_id = ${input.ownerCallerId}
    `
      if (selected.some((row) => row.session_id && row.session_id !== input.sessionId)) {
        return yield* Effect.fail(
          new Error('Attachment capability is already bound to another Session.'),
        )
      }
      const selectedIds = new Set(selected.map((row) => row.id))
      const missing = input.attachmentIds.find((id) => !selectedIds.has(id))
      if (missing) {
        return yield* Effect.fail(new Error(`Attachment capability was not found: ${missing}`))
      }
      yield* sql`
      UPDATE session_prepared_attachments
      SET session_id = ${input.sessionId}, bound_at = COALESCE(bound_at, ${now}), expires_at = ${null}
      WHERE id IN ${sql.in(input.attachmentIds)} AND owner_caller_id = ${input.ownerCallerId}
    `
    }),
  )
}

function cleanupUnreferenced(sql: SqlClient.SqlClient, sessionId: string) {
  return sql.withTransaction(
    Effect.gen(function* () {
      const intentReferenced = yield* referencedSessionAttachmentIds(sql, sessionId)
      // Attachments a Follow-up edit named stay a while longer, so a retried save or a lost edit
      // queued as a new message can still bind them.
      const retained = yield* retainedFollowUpEditAttachmentIds(sql, sessionId, monotonicNowMs())
      const referenced = new Set([...intentReferenced, ...retained])
      if (referenced.size === 0) {
        yield* sql`DELETE FROM session_prepared_attachments WHERE session_id = ${sessionId}`
        return
      }
      yield* sql`DELETE FROM session_prepared_attachments WHERE session_id = ${sessionId} AND id NOT IN ${sql.in([...referenced])}`
    }),
  )
}

function prepareAttachments(
  sql: SqlClient.SqlClient,
  policy: AttachmentStoragePolicy,
  input: Parameters<SessionControlAttachmentServiceShape['prepare']>[0],
) {
  return Effect.tryPromise({
    try: () => prepareAttachmentFiles(input),
    catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
  }).pipe(
    Effect.flatMap((attachments) => {
      const stable = attachments.map((attachment, index) => ({
        ...attachment,
        id: stableAttachmentId({
          ownerCallerId: input.ownerCallerId,
          requestId: input.requestId,
          index,
          attachment,
        }),
      }))
      const publicAttachments = stable.map(toPublicPreparedAttachment)
      const now = Date.now()
      return sql
        .withTransaction(
          Effect.gen(function* () {
            yield* cleanupExpiredAttachments(sql, now)
            yield* Effect.forEach(
              stable,
              (attachment) => sql`
          INSERT INTO session_prepared_attachments (
            id, owner_caller_id, preparation_request_id, session_id, kind, origin, name, real_path,
            mime_type, size_bytes, source_base64, extracted_text, created_at, bound_at, expires_at, browser_preview_json
          ) VALUES (
            ${attachment.id}, ${input.ownerCallerId}, ${input.requestId}, ${null}, ${attachment.kind},
            ${attachment.origin ?? 'user-file'}, ${attachment.name}, ${attachment.path},
            ${attachment.mimeType}, ${attachment.sizeBytes}, ${attachment.immutableSourceBase64},
            ${attachment.extractedText}, ${now}, ${null}, ${now + policy.unboundTtlMs}, ${browserAttachmentMetadataJson(attachment.browserPreview)}
          ) ON CONFLICT(id) DO NOTHING
        `,
            )
            yield* assertStorageQuota(sql, input.ownerCallerId, policy)
          }),
        )
        .pipe(Effect.as(publicAttachments))
    }),
  )
}

function resolveAttachments(
  sql: SqlClient.SqlClient,
  input: Parameters<SessionControlAttachmentServiceShape['resolve']>[0],
) {
  return Effect.gen(function* () {
    if (input.attachmentIds.length === 0) return []
    yield* bindAttachments(sql, input)
    const rows = yield* sql<PreparedAttachmentRow>`
      SELECT id, kind, origin, name, real_path, mime_type, size_bytes, source_base64, extracted_text, browser_preview_json
      FROM session_prepared_attachments WHERE id IN ${sql.in(input.attachmentIds)}
        AND owner_caller_id = ${input.ownerCallerId}
    `
    const byId = new Map(rows.map((row) => [row.id, row]))
    const ordered = input.attachmentIds.map((id) => {
      const row = byId.get(id)
      if (!row) throw new Error(`Attachment capability was not found: ${id}`)
      return row
    })
    const hydrated = ordered.map((row) => {
      const attachment = attachmentFromRow(row)
      // Auto-pastes are prompts: their bounded preview must not truncate the model input.
      if (attachment.kind !== 'image' && attachment.kind !== 'pdf') {
        return {
          ...attachment,
          extractedText:
            attachment.origin === 'auto-paste-text'
              ? Buffer.from(row.source_base64, 'base64').toString('utf8')
              : attachment.extractedText,
          source: null,
        }
      }
      return {
        ...attachment,
        source: { type: 'data' as const, value: row.source_base64, mimeType: attachment.mimeType },
      }
    })
    return yield* withChatFolderCopies(sql, input.sessionId, ordered, hydrated)
  })
}

export function createSessionControlAttachmentService(
  sql: SqlClient.SqlClient,
  policy: AttachmentStoragePolicy,
) {
  return {
    prepare: (input: Parameters<SessionControlAttachmentServiceShape['prepare']>[0]) =>
      prepareAttachments(sql, policy, input),
    bind: (input: Parameters<SessionControlAttachmentServiceShape['bind']>[0]) =>
      bindAttachments(sql, input),
    cleanupUnreferenced: (
      input: Parameters<SessionControlAttachmentServiceShape['cleanupUnreferenced']>[0],
    ) => cleanupUnreferenced(sql, input.sessionId),
    resolve: (input: Parameters<SessionControlAttachmentServiceShape['resolve']>[0]) =>
      resolveAttachments(sql, input),
    assertCapacity: (
      input: Parameters<SessionControlAttachmentServiceShape['assertCapacity']>[0],
    ) => assertCapacity(sql, policy, input),
    discardUnbound: (
      input: Parameters<SessionControlAttachmentServiceShape['discardUnbound']>[0],
    ) => discardUnbound(sql, input),
    release: (input: Parameters<SessionControlAttachmentServiceShape['release']>[0]) =>
      input.attachmentIds.length === 0
        ? Effect.void
        : sql`
      DELETE FROM session_prepared_attachments WHERE id IN ${sql.in(input.attachmentIds)}
        AND session_id = ${input.sessionId} AND owner_caller_id = ${input.ownerCallerId}
    `.pipe(Effect.asVoid),
  } satisfies SessionControlAttachmentServiceShape
}
