import { decodeUnknownOrThrow } from '@shared/schema'
import { preparedAttachmentSchema } from '@shared/schemas/validation'
import type { PreparedAttachment } from '@shared/types/agent'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import { SessionControlAttachmentService } from '../ports/session-control-attachment-service'
import { assertImageAttachmentSize, imageAttachmentCopyName } from '../utils/attachment-image-copy'
import {
  appendImageUploadPart,
  beginImageUpload,
  completeImageUpload,
} from '../utils/attachment-image-upload'
import { forgetPreparedAttachment, rememberPreparedAttachment } from '../utils/attachment-registry'
import {
  ensureTempAttachmentsDirectory,
  isNamedTempAttachmentDirectory,
  writeNamedTempAttachment,
} from '../utils/attachment-temp-directory'
import { configureHostAttachmentRegistry } from '../utils/attachment-temp-files'
import {
  attachmentImageFileNameArgumentSchema,
  attachmentImageMimeTypeArgumentSchema,
  attachmentImagePartArgumentSchema,
  imageUploadCompletionArgumentSchema,
  imageUploadIdArgumentSchema,
  imageUploadOffsetArgumentSchema,
  imageUploadTotalBytesArgumentSchema,
} from './host-attachment-arguments'
import { decodeSessionOperationArgument } from './host-ui-session-operation-validation'
import { realPathAsStored } from '../adapters/filesystem/real-path-as-stored'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { withFileSystem } from '../platform/platform-file-errors'

const DESKTOP_ATTACHMENT_OWNER = 'gui:local-user'

function toError(cause: unknown) {
  return cause instanceof Error ? cause : new Error(String(cause))
}

function promise<A>(run: () => Promise<A>) {
  return Effect.tryPromise({ try: run, catch: toError })
}

function removeQuietly(target: string, recursive: boolean) {
  return Effect.promise(() =>
    withFileSystem((fs) => fs.remove(target, { recursive, force: true })).catch(() => undefined),
  )
}

/**
 * The Host prepares the copy as the file it is. Its attachment store accepts no `session-resource`
 * origin, and the origin means nothing to a send: the attachment carries it, below, as the mark
 * that the Host owns the copy and deletes it when the chip is let go of (#465).
 */
function prepareImageCopy(copyPath: string) {
  const path = platformPath()
  const copyDirectory = path.dirname(copyPath)
  // A HEIC becomes the JPEG the Host decoded into a file of its own, outside the copy directory.
  let hostOwnedPath: string | null = null
  return Effect.gen(function* () {
    const service = yield* SessionControlAttachmentService
    const prepared = yield* service.prepare({
      baseDirectory: copyDirectory,
      entries: [{ path: copyPath, origin: 'user-file' }],
      ownerCallerId: DESKTOP_ATTACHMENT_OWNER,
      requestId: globalThis.crypto.randomUUID(),
    })
    const [preparedImage] = prepared
    if (prepared.length !== 1 || preparedImage?.kind !== 'image') {
      return yield* Effect.fail(
        new Error(`Session Host did not prepare the image: ${path.basename(copyPath)}`),
      )
    }
    if (path.basename(path.dirname(preparedImage.path)) !== path.basename(copyDirectory)) {
      hostOwnedPath = preparedImage.path
      yield* promise(() =>
        withFileSystem((fs) => fs.remove(copyDirectory, { recursive: true, force: true })),
      )
    }
    const attachment: PreparedAttachment = { ...preparedImage, origin: 'session-resource' }
    configureHostAttachmentRegistry()
    yield* promise(() => rememberPreparedAttachment(attachment, attachment.path))
    return attachment
  }).pipe(
    // Also when interrupted: a Host UI request ends when its connection closes.
    Effect.onExit((exit) =>
      Exit.isSuccess(exit)
        ? Effect.void
        : Effect.gen(function* () {
            yield* removeQuietly(copyDirectory, true)
            if (hostOwnedPath) yield* removeQuietly(hostOwnedPath, false)
          }),
    ),
  )
}

/** Removes a copy directory unless the operation succeeded, interruption included. */
function removeUnlessSucceeded(directory: string) {
  return <A, E, R>(self: Effect.Effect<A, E, R>) =>
    self.pipe(
      Effect.onExit((exit) =>
        Exit.isSuccess(exit) ? Effect.void : removeQuietly(directory, true),
      ),
    )
}

/**
 * An image that exists only as bytes: a pasted screenshot, or a Session resource added to the
 * draft. The Host writes its copy under the name the person sees and prepares it as it prepares a
 * picked file, so it also reads the image's text and decodes a HEIC (ADR 0068).
 */
export function prepareImageAttachmentFromBytes(input: {
  readonly bytes: Uint8Array
  readonly fileName: string
  readonly mimeType: string
}) {
  return Effect.gen(function* () {
    const copyPath = yield* promise(async () => {
      assertImageAttachmentSize(input.bytes.byteLength, input.fileName)
      const name = imageAttachmentCopyName(input)
      return writeNamedTempAttachment(input.bytes, name, 'resource')
    })
    return yield* prepareImageCopy(copyPath)
  })
}

/** Names the finished upload's file after the image and prepares it like every other image copy. */
function prepareCompletedUpload(
  input: { readonly fileName: string; readonly mimeType: string },
  upload: { readonly uploadId: string; readonly offset: number; readonly bytes: Uint8Array },
) {
  const path = platformPath()
  return Effect.gen(function* () {
    const completed = yield* promise(() =>
      completeImageUpload(upload.uploadId, upload.offset, upload.bytes),
    )
    const copyPath = yield* promise(async () => {
      const target = path.join(completed.directory, imageAttachmentCopyName(input))
      await withFileSystem((fs) => fs.rename(completed.partPath, target))
      return target
    }).pipe(removeUnlessSucceeded(completed.directory))
    return yield* prepareImageCopy(copyPath)
  })
}

/**
 * `attachments:prepare-image-from-base64`, where the window's `attachments:prepare-image-from-bytes`
 * relays a pasted image as base64. An image larger than one part arrives in parts first
 * (`attachments:upload-image-chunk`), and this call carries the last one with the upload it
 * completes.
 */
export function prepareImageAttachmentOperation(
  rawBytes: unknown,
  rawFileName: unknown,
  rawMimeType: unknown,
  rawUpload?: unknown,
) {
  return Effect.gen(function* () {
    const base64 = yield* decodeSessionOperationArgument(
      attachmentImagePartArgumentSchema,
      rawBytes,
    )
    const fileName = yield* decodeSessionOperationArgument(
      attachmentImageFileNameArgumentSchema,
      rawFileName,
    )
    const mimeType = yield* decodeSessionOperationArgument(
      attachmentImageMimeTypeArgumentSchema,
      rawMimeType,
    )
    const bytes = Buffer.from(base64, 'base64')
    if (rawUpload === undefined) {
      return yield* prepareImageAttachmentFromBytes({ bytes, fileName, mimeType })
    }
    const upload = yield* decodeSessionOperationArgument(
      imageUploadCompletionArgumentSchema,
      rawUpload,
    )
    return yield* prepareCompletedUpload({ fileName, mimeType }, { ...upload, bytes })
  })
}

const BASE64_BYTES_PER_GROUP = 3
const BASE64_CHARACTERS_PER_GROUP = 4

/**
 * `attachments:begin-image-upload`: a pasted image larger than one Host call says its size before
 * its first part. One the attachment quota cannot take is refused here, with the quota's own
 * message, instead of after every part crossed (the quota counts the image as base64).
 */
export function beginImageUploadOperation(rawUploadId: unknown, rawTotalBytes: unknown) {
  return Effect.gen(function* () {
    const uploadId = yield* decodeSessionOperationArgument(imageUploadIdArgumentSchema, rawUploadId)
    const totalBytes = yield* decodeSessionOperationArgument(
      imageUploadTotalBytesArgumentSchema,
      rawTotalBytes,
    )
    const service = yield* SessionControlAttachmentService
    yield* service.assertCapacity({
      ownerCallerId: DESKTOP_ATTACHMENT_OWNER,
      additionalBytes: Math.ceil(totalBytes / BASE64_BYTES_PER_GROUP) * BASE64_CHARACTERS_PER_GROUP,
    })
    yield* Effect.try({ try: () => beginImageUpload(uploadId, totalBytes), catch: toError })
  })
}

/** `attachments:upload-image-chunk`: one part of a pasted image larger than one Host call. */
export function appendImageUploadChunkOperation(
  rawUploadId: unknown,
  rawOffset: unknown,
  rawBytes: unknown,
) {
  return Effect.gen(function* () {
    const uploadId = yield* decodeSessionOperationArgument(imageUploadIdArgumentSchema, rawUploadId)
    const offset = yield* decodeSessionOperationArgument(imageUploadOffsetArgumentSchema, rawOffset)
    const base64 = yield* decodeSessionOperationArgument(
      attachmentImagePartArgumentSchema,
      rawBytes,
    )
    return yield* promise(() =>
      appendImageUploadPart(uploadId, offset, Buffer.from(base64, 'base64')),
    )
  })
}

/** Deletes the copy of a pasted or Session resource image the Host wrote, once nothing holds it. */
async function discardImageCopy(attachment: PreparedAttachment) {
  const path = platformPath()
  configureHostAttachmentRegistry()
  const forgotten = await forgetPreparedAttachment(attachment)
  if (!forgotten) return
  // The directory removed whole is the copy's own, found from where the file really is, and only
  // one that sits directly in the temp attachments directory.
  // Both real paths are compared as strings, so each is spelled as the file system stores it.
  const realPath = await runPlatformEffect(realPathAsStored(attachment.path)).catch(() => null)
  const directory = realPath === null ? null : path.dirname(realPath)
  const attachmentsDirectory = await ensureTempAttachmentsDirectory()
  const tempDirectory = await runPlatformEffect(realPathAsStored(attachmentsDirectory))
  if (
    directory !== null &&
    path.dirname(directory) === tempDirectory &&
    isNamedTempAttachmentDirectory(path.basename(directory))
  ) {
    await withFileSystem((fs) => fs.remove(directory, { recursive: true, force: true }))
    return
  }
  await withFileSystem((fs) => fs.remove(attachment.path, { force: true }))
}

/**
 * `attachments:discard`: a chip was let go of before a send. The Host deletes its unbound row, so
 * the attachment stops counting against the caller's quota, and the copy it wrote of a pasted or
 * Session resource image. A file the person picked is theirs and is never deleted; a row a
 * Session already holds is left alone.
 */
export function discardAttachmentOperation(rawAttachment: unknown) {
  return Effect.gen(function* () {
    const attachment = yield* Effect.try({
      try: () => decodeUnknownOrThrow(preparedAttachmentSchema, rawAttachment),
      catch: toError,
    })
    // A copy's registry entry must match before anything goes, so a forged request deletes nothing.
    if (attachment.origin === 'session-resource') {
      yield* promise(() => discardImageCopy(attachment))
    }
    const service = yield* SessionControlAttachmentService
    yield* service.discardUnbound({
      attachmentIds: [attachment.id],
      ownerCallerId: DESKTOP_ATTACHMENT_OWNER,
    })
  })
}
