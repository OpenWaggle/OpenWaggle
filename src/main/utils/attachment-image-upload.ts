import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { ATTACHMENT } from '@shared/constants/resource-limits'
import { TIME_UNIT } from '@shared/constants/time'
import { ATTACHMENT_IMAGE_UPLOAD_CHUNK_BYTES } from '@shared/types/host-ui-machine-channels/attachments'
import { createLogger } from '../logger'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { ensureTempAttachmentsDirectory } from './attachment-temp-directory'

const logger = createLogger('attachments/image-upload')

/** Pasted images being received at once; one past it is refused, never queued. */
const MAX_PENDING_IMAGE_UPLOADS = 8
/** An upload no part reached for this long is dropped with its file. */
const IMAGE_UPLOAD_IDLE_MS = 2 * TIME_UNIT.SECONDS_PER_MINUTE * TIME_UNIT.MILLISECONDS_PER_SECOND
const PRIVATE_ATTACHMENT_FILE_MODE = 0o600
const PRIVATE_ATTACHMENT_DIRECTORY_MODE = 0o700
/** The file the parts are written to, renamed to the image's own name when the last part lands. */
const UPLOAD_PART_FILE_NAME = 'upload.part'

interface PendingImageUpload {
  /** Set once the first part is written; the slot is held from `beginImageUpload`. */
  directory: string | null
  /** The size the upload began with; no part may go past it, and the last one reaches it. */
  readonly totalBytes: number
  receivedBytes: number
  busy: boolean
  timer: ReturnType<typeof setTimeout> | null
}

const uploads = new Map<string, PendingImageUpload>()

function partPathOf(directory: string) {
  return platformPath().join(directory, UPLOAD_PART_FILE_NAME)
}

function dropUpload(uploadId: string, upload: PendingImageUpload) {
  if (upload.timer) clearTimeout(upload.timer)
  upload.timer = null
  if (uploads.get(uploadId) === upload) uploads.delete(uploadId)
}

async function removeUploadDirectory(upload: PendingImageUpload) {
  if (upload.directory === null) return
  const directory = upload.directory
  await runPlatformEffect(
    FileSystem.FileSystem.use((fs) => fs.remove(directory, { recursive: true, force: true })).pipe(
      Effect.catch((error) =>
        Effect.sync(() =>
          logger.warn('Failed to remove an image upload', { error: error.message }),
        ),
      ),
    ),
  )
}

/** Ends an upload and deletes what it received. */
async function endUpload(uploadId: string, upload: PendingImageUpload) {
  dropUpload(uploadId, upload)
  await removeUploadDirectory(upload)
}

function expireLater(uploadId: string, upload: PendingImageUpload) {
  if (upload.timer) clearTimeout(upload.timer)
  upload.timer = setTimeout(() => void endUpload(uploadId, upload), IMAGE_UPLOAD_IDLE_MS)
  upload.timer.unref()
}

/**
 * Starts an upload of `totalBytes` before any part is sent, so an image the Host cannot take is
 * refused before its bytes cross. It holds a slot synchronously, so uploads that begin together
 * cannot all pass the limit, and an upload no part reaches expires like an idle one.
 */
export function beginImageUpload(uploadId: string, totalBytes: number) {
  if (!Number.isSafeInteger(totalBytes) || totalBytes <= 0) {
    throw new Error('A pasted image upload must say how many bytes it sends.')
  }
  if (totalBytes > ATTACHMENT.MAX_IMAGE_SIZE_BYTES) {
    throw new Error('The pasted image is larger than an image attachment may be.')
  }
  if (uploads.has(uploadId)) throw new Error('This pasted image upload has already begun.')
  if (uploads.size >= MAX_PENDING_IMAGE_UPLOADS) {
    throw new Error('Too many pasted images are being received at once. Try again.')
  }
  const upload: PendingImageUpload = {
    directory: null,
    totalBytes,
    receivedBytes: 0,
    busy: false,
    timer: null,
  }
  uploads.set(uploadId, upload)
  expireLater(uploadId, upload)
}

/**
 * The directory is `resource-<uuid>`, a name the temp cleanup removes whole, so a part file the
 * Host never finished is swept a day later even when the Host stopped first.
 */
async function createUploadDirectory(upload: PendingImageUpload) {
  const directory = platformPath().join(
    await ensureTempAttachmentsDirectory(),
    `resource-${globalThis.crypto.randomUUID()}`,
  )
  await runPlatformEffect(
    FileSystem.FileSystem.use((fs) =>
      fs.makeDirectory(directory, { mode: PRIVATE_ATTACHMENT_DIRECTORY_MODE }),
    ),
  )
  upload.directory = directory
  return directory
}

function refusalOf(upload: PendingImageUpload | undefined, offset: number, bytes: Uint8Array) {
  if (!upload) return 'The pasted image upload has not begun, or it ended. Paste the image again.'
  if (bytes.byteLength === 0) return 'A pasted image part is empty. Paste the image again.'
  if (bytes.byteLength > ATTACHMENT_IMAGE_UPLOAD_CHUNK_BYTES) {
    return 'A pasted image part is larger than one part may be.'
  }
  if (upload.busy) return 'A pasted image part arrived before the one before it landed.'
  if (upload.receivedBytes !== offset) {
    return 'A pasted image part arrived out of order. Paste the image again.'
  }
  if (offset + bytes.byteLength > upload.totalBytes) {
    return 'A pasted image part goes past the size its upload began with. Paste the image again.'
  }
  return null
}

/** Takes the begun upload a part belongs to; a refused part ends it and deletes what it received. */
async function takeUpload(uploadId: string, offset: number, bytes: Uint8Array) {
  const upload = uploads.get(uploadId)
  const refusal = refusalOf(upload, offset, bytes)
  if (refusal !== null || !upload) {
    if (upload) await endUpload(uploadId, upload)
    throw new Error(refusal ?? 'The pasted image upload has not begun.')
  }
  // The idle clock stops while a part is written and starts again once it landed.
  if (upload.timer) clearTimeout(upload.timer)
  upload.timer = null
  upload.busy = true
  return upload
}

async function writePart(uploadId: string, offset: number, bytes: Uint8Array) {
  const upload = await takeUpload(uploadId, offset, bytes)
  try {
    const directory = upload.directory ?? (await createUploadDirectory(upload))
    await runPlatformEffect(
      FileSystem.FileSystem.use((fs) =>
        fs.writeFile(partPathOf(directory), bytes, {
          flag: offset === 0 ? 'wx' : 'a',
          mode: PRIVATE_ATTACHMENT_FILE_MODE,
        }),
      ),
    )
    if (uploads.get(uploadId) !== upload) {
      throw new Error('The pasted image upload ended. Paste the image again.')
    }
    upload.receivedBytes += bytes.byteLength
    return { upload, directory }
  } catch (cause) {
    await endUpload(uploadId, upload)
    throw cause
  } finally {
    upload.busy = false
  }
}

/**
 * Writes one part of a pasted image too large for one Host call, at the offset the Host has
 * received so far. Parts arrive one after another; a part that is empty, too large, out of order
 * or past the size the upload began with ends it and deletes what it received.
 */
export async function appendImageUploadPart(uploadId: string, offset: number, bytes: Uint8Array) {
  const { upload } = await writePart(uploadId, offset, bytes)
  expireLater(uploadId, upload)
  return { receivedBytes: upload.receivedBytes }
}

/**
 * Writes the last part and hands the finished file over: the caller owns its directory, a
 * `resource-<uuid>` copy directory, from then on.
 */
export async function completeImageUpload(uploadId: string, offset: number, bytes: Uint8Array) {
  const { upload, directory } = await writePart(uploadId, offset, bytes)
  if (upload.receivedBytes !== upload.totalBytes) {
    await endUpload(uploadId, upload)
    throw new Error('The pasted image ended before all of it arrived. Paste the image again.')
  }
  dropUpload(uploadId, upload)
  return { directory, partPath: partPathOf(directory), sizeBytes: upload.receivedBytes }
}

export function resetImageUploadsForTests() {
  for (const [uploadId, upload] of uploads) dropUpload(uploadId, upload)
}
