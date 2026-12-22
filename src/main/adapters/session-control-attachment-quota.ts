import type * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import type { AttachmentStoragePolicy } from './session-control-attachment-service'

interface StoredBytesRow {
  readonly bytes: number
}

const CALLER_QUOTA_REACHED =
  'Unsent attachments have used up their space. Remove or send some to make room. OpenWaggle also clears an unsent attachment 24 hours after it was added.'
const GLOBAL_QUOTA_REACHED =
  'OpenWaggle is holding as many attachments as it can. Remove some unsent ones to make room. OpenWaggle also clears an unsent attachment 24 hours after it was added.'

/**
 * Enforces both the SQLite inline-attachment quota (`source_base64`, browser preview metadata,
 * browser extracted text) and the separate disk quota for staged copy-only `file` rows
 * (`size_bytes` where `kind = 'file' AND source_base64 = ''`).
 */
export function assertStorageQuota(
  sql: SqlClient.SqlClient,
  ownerCallerId: string,
  policy: AttachmentStoragePolicy,
  additionalBytes = 0,
  additionalStagedBytes = 0,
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
    const globalStaged = yield* sql<StoredBytesRow>`
      SELECT COALESCE(SUM(size_bytes), 0) AS bytes FROM session_prepared_attachments
      WHERE kind = 'file' AND source_base64 = ''
    `
    if ((globalStaged[0]?.bytes ?? 0) + additionalStagedBytes > policy.maxStagedBytesGlobal) {
      return yield* Effect.fail(new Error(GLOBAL_QUOTA_REACHED))
    }
    const ownerStaged = yield* sql<StoredBytesRow>`
      SELECT COALESCE(SUM(size_bytes), 0) AS bytes FROM session_prepared_attachments
      WHERE owner_caller_id = ${ownerCallerId} AND session_id IS NULL
        AND kind = 'file' AND source_base64 = ''
    `
    if (
      (ownerStaged[0]?.bytes ?? 0) + additionalStagedBytes >
      policy.maxUnboundStagedBytesPerOwner
    ) {
      return yield* Effect.fail(new Error(CALLER_QUOTA_REACHED))
    }
  })
}
