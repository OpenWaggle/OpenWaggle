import * as SqlClient from 'effect/sql/SqlClient'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import { appPaths } from '../host-shell/app-paths'
import { createLogger } from '../logger'
import {
  cleanupOrphanedSessionAttachments,
  cleanupStagedAttachments,
  cleanupTempAttachments,
  configureHostAttachmentRegistry,
} from '../utils/attachment-temp-files'
import { sweepOrphanedModelDownloads } from '../utils/model-download-temp-sweep'
import { sessionScratchRoot } from '../utils/session-scratch-directory'
import { sweepSessionScratchDirectories } from '../utils/session-scratch-sweep'
import { platformPath } from '../platform/platform-services'

const logger = createLogger('session-scratch-sweep')

/** Remove scratch directories of Sessions that were deleted or archived while no Host ran. */
export function sweepSessionScratchDirectoriesOnce(
  options: { readonly root?: string; readonly now?: number } = {},
) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<{ readonly id: string }>`SELECT id FROM sessions WHERE archived = 0`
    const removed = yield* Effect.tryPromise(() =>
      sweepSessionScratchDirectories(
        rows.map((row) => row.id),
        options.root ?? sessionScratchRoot(),
        options.now ?? Date.now(),
      ),
    )
    if (removed > 0) logger.info('Removed stale session scratch directories', { removed })
    return removed
  })
}

/**
 * Expires unbound prepared attachments past their TTL, sweeps unreferenced disk-backed staged
 * attachment files, and removes orphaned `<userData>/session-attachments/<sessionId>` folders.
 */
export function sweepStagedAndSessionAttachmentsOnce(
  options: {
    readonly stagedRoot?: string
    readonly sessionAttachmentsRoot?: string
    readonly now?: number
  } = {},
) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const now = options.now ?? Date.now()
    yield* sql`DELETE FROM session_prepared_attachments WHERE expires_at IS NOT NULL AND expires_at <= ${now}`
    const [activeStagedRows, liveSessionRows] = yield* Effect.all([
      sql<{ readonly id: string }>`
        SELECT id FROM session_prepared_attachments WHERE kind = 'file' AND source_base64 = ''
      `,
      sql<{ readonly id: string }>`SELECT id FROM sessions`,
    ])
    const activeAttachmentIds = new Set(activeStagedRows.map((row) => row.id))
    const liveSessionIds = new Set(liveSessionRows.map((row) => row.id))
    const removedStaged = yield* Effect.tryPromise(() =>
      cleanupStagedAttachments({
        activeAttachmentIds,
        ...(options.stagedRoot === undefined ? {} : { root: options.stagedRoot }),
        now,
      }),
    )
    const removedSessionDirs = yield* Effect.tryPromise(() =>
      cleanupOrphanedSessionAttachments(liveSessionIds, options.sessionAttachmentsRoot, now),
    )
    if (removedStaged > 0 || removedSessionDirs > 0) {
      logger.info('Removed stale staged or deleted Session attachments', {
        removedStaged,
        removedSessionDirs,
      })
    }
    return { removedStaged, removedSessionDirs }
  })
}

const MODELS_DIRECTORY_NAME = 'models'

/** Remove model downloads an interrupted Whisper or embedding download left in `<userData>/models`. */
export function sweepOrphanedModelDownloadsOnce(
  options: { readonly root?: string; readonly now?: number } = {},
) {
  const path = platformPath()
  return Effect.gen(function* () {
    const root = options.root ?? path.join(appPaths.userData(), MODELS_DIRECTORY_NAME)
    const result = yield* Effect.tryPromise(() =>
      sweepOrphanedModelDownloads(root, options.now ?? Date.now()),
    )
    if (result.removedFiles > 0) logger.info('Removed orphaned model downloads', result)
    return result
  })
}

function warnUnlessInterrupted(message: string) {
  return Effect.catchCause((cause: Cause.Cause<unknown>) =>
    Effect.sync(() => {
      if (Cause.hasInterruptsOnly(cause)) return
      logger.warn(message, { cause: Cause.pretty(cause) })
    }),
  )
}

/**
 * The Host's disk sweeps once it serves clients: stale Session scratch directories, orphaned
 * model downloads, then temporary, staged and deleted-Session attachment copies (the Host is their
 * only writer, ADR 0079). Each failure is logged alone.
 */
export const runSessionScratchSweepBackground = Effect.forkScoped(
  Effect.gen(function* () {
    yield* sweepSessionScratchDirectoriesOnce().pipe(
      warnUnlessInterrupted('Session scratch directory sweep failed'),
    )
    yield* sweepOrphanedModelDownloadsOnce().pipe(
      warnUnlessInterrupted('Orphaned model download sweep failed'),
    )
    yield* Effect.sync(configureHostAttachmentRegistry)
    yield* Effect.tryPromise(() => cleanupTempAttachments()).pipe(
      warnUnlessInterrupted('Temporary attachment cleanup failed'),
    )
    yield* sweepStagedAndSessionAttachmentsOnce().pipe(
      warnUnlessInterrupted('Staged and Session attachment sweep failed'),
    )
  }),
)
