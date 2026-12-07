import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { ATTACHMENT } from '@shared/constants/resource-limits'
import { TIME_UNIT } from '@shared/constants/time'
import { ATTACHMENT_IMAGE_UPLOAD_CHUNK_BYTES } from '@shared/types/host-ui-machine-channels/attachments'
import { createLogger } from '../logger'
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
  readonly directory: string
  readonly partPath: string
  receivedBytes: number
  busy: boolean
  timer: ReturnType<typeof setTimeout> | null
}

const uploads = new Map<string, PendingImageUpload>()

function dropUpload(uploadId: string, upload: PendingImageUpload) {
  if (upload.timer) clearTimeout(upload.timer)
  upload.timer = null
  if (uploads.get(uploadId) === upload) uploads.delete(uploadId)
}

function removeUploadDirectory(upload: PendingImageUpload) {
  return fs.rm(upload.directory, { recursive: true, force: true }).catch((error: unknown) => {
    logger.warn('Failed to remove an image upload', {
      error: error instanceof Error ? error.message : String(error),
    })
  })
}

function expireLater(uploadId: string, upload: PendingImageUpload) {
  if (upload.timer) clearTimeout(upload.timer)
  upload.timer = setTimeout(() => {
    dropUpload(uploadId, upload)
    void removeUploadDirectory(upload)
  }, IMAGE_UPLOAD_IDLE_MS)
  upload.timer.unref()
}

/**
 * The directory is `resource-<uuid>`, a name the temp cleanup removes whole, so a part file the
 * Host never finished is swept a day later even when the Host stopped first.
 */
async function startUpload(uploadId: string) {
  if (uploads.size >= MAX_PENDING_IMAGE_UPLOADS) {
    throw new Error('Too many pasted images are being received at once. Try again.')
  }
  const directory = path.join(await ensureTempAttachmentsDirectory(), `resource-${randomUUID()}`)
  await fs.mkdir(directory, { mode: PRIVATE_ATTACHMENT_DIRECTORY_MODE })
  const upload: PendingImageUpload = {
    directory,
    partPath: path.join(directory, UPLOAD_PART_FILE_NAME),
    receivedBytes: 0,
    busy: false,
    timer: null,
  }
  uploads.set(uploadId, upload)
  return upload
}

function checkPart(upload: PendingImageUpload | undefined, offset: number, bytes: Uint8Array) {
  if (bytes.byteLength > ATTACHMENT_IMAGE_UPLOAD_CHUNK_BYTES) {
    throw new Error('A pasted image part is larger than one part may be.')
  }
  if (upload?.busy) throw new Error('A pasted image part arrived before the one before it landed.')
  if ((upload?.receivedBytes ?? 0) !== offset) {
    throw new Error('A pasted image part arrived out of order. Paste the image again.')
  }
  if (offset + bytes.byteLength > ATTACHMENT.MAX_IMAGE_SIZE_BYTES) {
    throw new Error('The pasted image is larger than an image attachment may be.')
  }
}

async function writePart(uploadId: string, offset: number, bytes: Uint8Array) {
  const existing = uploads.get(uploadId)
  checkPart(existing, offset, bytes)
  const upload = existing ?? (await startUpload(uploadId))
  upload.busy = true
  try {
    await fs.writeFile(upload.partPath, bytes, {
      flag: offset === 0 ? 'wx' : 'a',
      mode: PRIVATE_ATTACHMENT_FILE_MODE,
    })
    upload.receivedBytes += bytes.byteLength
    return upload
  } catch (cause) {
    dropUpload(uploadId, upload)
    await removeUploadDirectory(upload)
    throw cause
  } finally {
    upload.busy = false
  }
}

/**
 * Writes one part of a pasted image too large for one Host call, at the offset the Host has
 * received so far. Parts arrive one after another; a part out of order ends the upload.
 */
export async function appendImageUploadPart(uploadId: string, offset: number, bytes: Uint8Array) {
  const upload = await writePart(uploadId, offset, bytes)
  expireLater(uploadId, upload)
  return { receivedBytes: upload.receivedBytes }
}

/**
 * Writes the last part and hands the finished file over: the caller owns its directory, a
 * `resource-<uuid>` copy directory, from then on.
 */
export async function completeImageUpload(uploadId: string, offset: number, bytes: Uint8Array) {
  const upload = await writePart(uploadId, offset, bytes)
  dropUpload(uploadId, upload)
  return { directory: upload.directory, partPath: upload.partPath, sizeBytes: upload.receivedBytes }
}

export function resetImageUploadsForTests() {
  for (const [uploadId, upload] of uploads) dropUpload(uploadId, upload)
}
