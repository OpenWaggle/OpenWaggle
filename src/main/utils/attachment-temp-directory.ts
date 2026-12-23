import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { BYTES_PER_KIBIBYTE } from '@shared/constants/resource-limits'
import { sha256Hasher } from '../adapters/platform/hashing'
import type { ProtectedFileHandle } from '../adapters/protected-files/protected-files'
import { appPaths } from '../host-shell/app-paths'
import { isAlreadyExists } from '../platform/platform-file-errors'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { attachmentSizeLimitError } from './attachment-read-plan'

/**
 * The directory the Session Host writes copies of attachments the app produced itself into
 * (ADR 0079): a pasted image or a Session resource copy
 * (`application/host-image-attachment-operations.ts`), the JPEG a HEIC is decoded into
 * (`utils/attachment-preparation.ts`) and a prompt written from long text
 * (`utils/attachment-temp-files.ts`). The window writes none of them.
 */
const TEMP_ATTACHMENTS_DIRECTORY_NAME = 'temp-attachments'
/** Disk-backed staged bytes for copy-only `kind: 'file'` attachments (ADR 0076 amendment). */
const STAGED_ATTACHMENTS_DIRECTORY_NAME = 'staged-attachments'
/** Delivered copy-only attachments owned by each project Session, outside any git checkout. */
const SESSION_ATTACHMENTS_DIRECTORY_NAME = 'session-attachments'
const STAGED_COPY_CHUNK_BYTES = BYTES_PER_KIBIBYTE * BYTES_PER_KIBIBYTE
const STAGED_TEMP_FILE_PREFIX = 'tmp-'
const STAGED_FILE_EXTENSION = '.bin'
const SAFE_SEGMENT_PATTERN = /^[a-zA-Z0-9._-]+$/u

function tempAttachmentsDirectory() {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = path.join(appPaths.userData(), TEMP_ATTACHMENTS_DIRECTORY_NAME)
    yield* fs.makeDirectory(directory, { recursive: true })
    return directory
  })
}

export function ensureTempAttachmentsDirectory() {
  return runPlatformEffect(tempAttachmentsDirectory())
}

/** Private to the app, like every copy the Host writes here. */
const PRIVATE_ATTACHMENT_FILE_MODE = 0o600

/**
 * Writes the JPEG the Host decodes a HEIC into, and answers the path the attachment then owns:
 * hydration re-reads that path and checks it against `sizeBytes`. Its `attachment-` prefix tells
 * it apart in a support log from the `resource-<uuid>/` copies of pasted and resource images.
 */
export function writeTempAttachment(bytes: Uint8Array, extension: string, prefix: 'attachment') {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* tempAttachmentsDirectory()
      const filePath = path.join(
        directory,
        `${prefix}-${globalThis.crypto.randomUUID()}${extension}`,
      )
      yield* fs.writeFile(filePath, bytes, { flag: 'wx', mode: PRIVATE_ATTACHMENT_FILE_MODE })
      return filePath
    }),
  )
}

/** Only the app reads a directory a named copy lives in. */
const PRIVATE_ATTACHMENT_DIRECTORY_MODE = 0o700
const NAMED_TEMP_ATTACHMENT_DIRECTORY_PATTERN =
  /^(?:attachment|resource)-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u

/** Whether a temp-attachments entry is a directory `writeNamedTempAttachment` made. */
export function isNamedTempAttachmentDirectory(name: string) {
  return NAMED_TEMP_ATTACHMENT_DIRECTORY_PATTERN.test(name)
}

/**
 * Writes a copy the Session Host prepares, in a directory of its own so the file carries the name
 * the person sees: the Host names an attachment after its file (as `createTempPromptPath` does for
 * a named prompt). The directory is `<prefix>-<uuid>`, which the temp cleanup knows.
 */
export function writeNamedTempAttachment(bytes: Uint8Array, fileName: string, prefix: 'resource') {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = path.join(
        yield* tempAttachmentsDirectory(),
        `${prefix}-${globalThis.crypto.randomUUID()}`,
      )
      yield* fs.makeDirectory(directory, { mode: PRIVATE_ATTACHMENT_DIRECTORY_MODE })
      const filePath = path.join(directory, fileName)
      yield* fs
        .writeFile(filePath, bytes, { flag: 'wx', mode: PRIVATE_ATTACHMENT_FILE_MODE })
        .pipe(
          Effect.tapError(() =>
            fs.remove(directory, { recursive: true, force: true }).pipe(Effect.ignore),
          ),
        )
      return filePath
    }),
  )
}

function assertSafePathSegment(segment: string, label: string) {
  if (!SAFE_SEGMENT_PATTERN.test(segment) || segment === '.' || segment === '..') {
    throw new Error(`Invalid ${label}: ${segment}`)
  }
  return segment
}

/** Root directory holding disk-backed staged copy-only attachments under `userData`. */
export function stagedAttachmentsRoot() {
  return platformPath().join(appPaths.userData(), STAGED_ATTACHMENTS_DIRECTORY_NAME)
}

function stagedAttachmentsDirectory() {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const directory = stagedAttachmentsRoot()
    yield* fs.makeDirectory(directory, { recursive: true, mode: PRIVATE_ATTACHMENT_DIRECTORY_MODE })
    return directory
  })
}

/** Deterministic staged path for a committed disk-backed attachment id. */
export function stagedAttachmentPathForId(attachmentId: string) {
  const safeId = assertSafePathSegment(attachmentId, 'attachment ID')
  return platformPath().join(stagedAttachmentsRoot(), `${safeId}${STAGED_FILE_EXTENSION}`)
}

/**
 * Stream-copies a guarded file handle directly to disk under `userData/staged-attachments/`,
 * hashing in chunks without buffering large binary/video files in memory or SQLite.
 */
export async function streamStageAttachmentFromHandle(
  handle: ProtectedFileHandle,
  filePath: string,
  maxBytes: number,
) {
  const path = platformPath()
  const directory = await runPlatformEffect(stagedAttachmentsDirectory())
  const stagedPath = path.join(
    directory,
    `${STAGED_TEMP_FILE_PREFIX}${globalThis.crypto.randomUUID()}${STAGED_FILE_EXTENSION}`,
  )
  const hash = sha256Hasher()
  const chunk = Buffer.allocUnsafe(STAGED_COPY_CHUNK_BYTES)
  let offset = 0
  try {
    await runPlatformEffect(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem
          const target = yield* fs.open(stagedPath, {
            flag: 'wx',
            mode: PRIVATE_ATTACHMENT_FILE_MODE,
          })
          while (true) {
            const readBytes = yield* Effect.tryPromise({
              try: () => handle.read(chunk, 0, chunk.byteLength, offset),
              catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
            })
            if (readBytes <= 0) break
            offset += readBytes
            if (offset > maxBytes) {
              return yield* Effect.fail(attachmentSizeLimitError(filePath, maxBytes))
            }
            const slice = chunk.subarray(0, readBytes)
            yield* target.writeAll(slice)
            hash.update(slice)
          }
        }),
      ),
    )
    return {
      stagedPath,
      sizeBytes: offset,
      contentSha256: hash.digest('hex'),
    }
  } catch (error) {
    await removeStagedTempFile(stagedPath)
    throw error
  }
}

/** Moves a temporary staged file into its final deterministic path for `attachmentId`. */
export function promoteStagedAttachment(tempPath: string, attachmentId: string) {
  const targetPath = stagedAttachmentPathForId(attachmentId)
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      yield* stagedAttachmentsDirectory()
      const targetExists = yield* fs.exists(targetPath).pipe(Effect.orElseSucceed(() => false))
      if (targetExists) {
        yield* fs.remove(tempPath, { force: true }).pipe(Effect.ignore)
        return { path: targetPath, created: false }
      }
      yield* fs
        .rename(tempPath, targetPath)
        .pipe(
          Effect.catch((error) =>
            isAlreadyExists(error)
              ? fs.remove(tempPath, { force: true }).pipe(Effect.ignore)
              : Effect.fail(error),
          ),
        )
      return { path: targetPath, created: true }
    }),
  )
}

export function removeStagedTempFile(tempPath: string) {
  return runPlatformEffect(
    FileSystem.FileSystem.use((fs) => fs.remove(tempPath, { force: true })).pipe(Effect.ignore),
  )
}

export function removeStagedAttachmentFile(attachmentId: string) {
  let targetPath: string
  try {
    targetPath = stagedAttachmentPathForId(attachmentId)
  } catch {
    return Promise.resolve()
  }
  return removeStagedTempFile(targetPath)
}

/** Promotes a batch of temporary staged files and returns a rollback cleanup for failures. */
export async function promoteStagedAttachmentBatch(
  items: readonly { readonly id: string; readonly stagedFilePath?: string }[],
) {
  const newlyPromotedIds: string[] = []
  const unpromotedTempPaths = new Set(
    items.flatMap((item) => (item.stagedFilePath ? [item.stagedFilePath] : [])),
  )
  const rollback = () =>
    Promise.all([
      ...[...unpromotedTempPaths].map(removeStagedTempFile),
      ...newlyPromotedIds.map(removeStagedAttachmentFile),
    ]).then(() => undefined)
  try {
    const stagedItems = items.flatMap((item) =>
      item.stagedFilePath ? [{ id: item.id, stagedFilePath: item.stagedFilePath }] : [],
    )
    await Promise.all(
      stagedItems.map(async (item) => {
        const { created } = await promoteStagedAttachment(item.stagedFilePath, item.id)
        unpromotedTempPaths.delete(item.stagedFilePath)
        if (created) newlyPromotedIds.push(item.id)
      }),
    )
    return { rollback }
  } catch (error) {
    await rollback()
    throw error
  }
}

/** Root directory holding project-Session-owned attachment copies under `userData`. */
export function sessionAttachmentsRoot() {
  return platformPath().join(appPaths.userData(), SESSION_ATTACHMENTS_DIRECTORY_NAME)
}

export function sessionAttachmentsDirectoryFor(sessionId: string) {
  const safeSessionId = assertSafePathSegment(sessionId, 'session ID')
  return platformPath().join(sessionAttachmentsRoot(), safeSessionId)
}

export function ensureSessionAttachmentsDirectory(sessionId: string) {
  const target = sessionAttachmentsDirectoryFor(sessionId)
  return runPlatformEffect(
    FileSystem.FileSystem.use((fs) =>
      fs.makeDirectory(target, { recursive: true, mode: PRIVATE_ATTACHMENT_DIRECTORY_MODE }),
    ).pipe(Effect.as(target)),
  )
}

export function removeSessionAttachmentsDirectory(sessionId: string) {
  let target: string
  try {
    target = sessionAttachmentsDirectoryFor(sessionId)
  } catch {
    return Promise.resolve()
  }
  return runPlatformEffect(
    FileSystem.FileSystem.use((fs) => fs.remove(target, { recursive: true, force: true })).pipe(
      Effect.ignore,
    ),
  )
}
