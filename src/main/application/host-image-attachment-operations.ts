import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { decodeUnknownOrThrow } from '@shared/schema'
import { preparedAttachmentSchema } from '@shared/schemas/validation'
import type { PreparedAttachment } from '@shared/types/agent'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import { SessionControlAttachmentService } from '../ports/session-control-attachment-service'
import { assertImageAttachmentSize, imageAttachmentCopyName } from '../utils/attachment-image-copy'
import { appendImageUploadPart, completeImageUpload } from '../utils/attachment-image-upload'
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
} from './host-attachment-arguments'
import { decodeSessionOperationArgument } from './host-ui-session-operation-validation'

const DESKTOP_ATTACHMENT_OWNER = 'gui:local-user'

function toError(cause: unknown) {
  return cause instanceof Error ? cause : new Error(String(cause))
}

function promise<A>(run: () => Promise<A>) {
  return Effect.tryPromise({ try: run, catch: toError })
}

function removeQuietly(target: string, recursive: boolean) {
  return Effect.promise(() => fs.rm(target, { recursive, force: true }).catch(() => undefined))
}

/**
 * The Host prepares the copy as the file it is. Its attachment store accepts no `session-resource`
 * origin, and the origin means nothing to a send: the attachment carries it, below, as the mark
 * that the Host owns the copy and deletes it when the chip is let go of (#465).
 */
function prepareImageCopy(copyPath: string) {
  const copyDirectory = path.dirname(copyPath)
  // A HEIC becomes the JPEG the Host decoded into a file of its own, outside the copy directory.
  let hostOwnedPath: string | null = null
  return Effect.gen(function* () {
    const service = yield* SessionControlAttachmentService
    const prepared = yield* service.prepare({
      baseDirectory: copyDirectory,
      entries: [{ path: copyPath, origin: 'user-file' }],
      ownerCallerId: DESKTOP_ATTACHMENT_OWNER,
      requestId: randomUUID(),
    })
    const [preparedImage] = prepared
    if (prepared.length !== 1 || preparedImage?.kind !== 'image') {
      return yield* Effect.fail(
        new Error(`Session Host did not prepare the image: ${path.basename(copyPath)}`),
      )
    }
    if (path.basename(path.dirname(preparedImage.path)) !== path.basename(copyDirectory)) {
      hostOwnedPath = preparedImage.path
      yield* promise(() => fs.rm(copyDirectory, { recursive: true, force: true }))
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
  return Effect.gen(function* () {
    const completed = yield* promise(() =>
      completeImageUpload(upload.uploadId, upload.offset, upload.bytes),
    )
    const copyPath = yield* promise(async () => {
      const target = path.join(completed.directory, imageAttachmentCopyName(input))
      await fs.rename(completed.partPath, target)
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

async function discardImageCopy(attachment: PreparedAttachment) {
  if (attachment.origin !== 'session-resource') {
    throw new Error('Only an undelivered Session resource attachment can be discarded.')
  }
  configureHostAttachmentRegistry()
  const forgotten = await forgetPreparedAttachment(attachment)
  if (!forgotten) return
  // The directory removed whole is the copy's own, found from where the file really is, and only
  // one that sits directly in the temp attachments directory.
  const realPath = await fs.realpath(attachment.path).catch(() => null)
  const directory = realPath === null ? null : path.dirname(realPath)
  const tempDirectory = await fs.realpath(await ensureTempAttachmentsDirectory())
  if (
    directory !== null &&
    path.dirname(directory) === tempDirectory &&
    isNamedTempAttachmentDirectory(path.basename(directory))
  ) {
    await fs.rm(directory, { recursive: true, force: true })
    return
  }
  await fs.rm(attachment.path, { force: true })
}

/** `attachments:discard`: the chip of an image copy the Host wrote was let go of before a send. */
export function discardImageAttachmentOperation(rawAttachment: unknown) {
  return Effect.gen(function* () {
    const attachment = yield* Effect.try({
      try: () => decodeUnknownOrThrow(preparedAttachmentSchema, rawAttachment),
      catch: toError,
    })
    yield* promise(() => discardImageCopy(attachment))
  })
}
