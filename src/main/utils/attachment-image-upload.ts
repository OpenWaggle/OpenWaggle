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
  /** Set once the directory exists; the slot is held from the first part's arrival. */
  directory: string | null
  receivedBytes: number
  busy: boolean
  timer: ReturnType<typeof setTimeout> | null
}

const uploads = new Map<string, PendingImageUpload>()

function partPathOf(directory: string) {
  return path.join(directory, UPLOAD_PART_FILE_NAME)
}

function dropUpload(uploadId: string, upload: PendingImageUpload) {
  if (upload.timer) clearTimeout(upload.timer)
  upload.timer = null
  if (uploads.get(uploadId) === upload) uploads.delete(uploadId)
}

async function removeUploadDirectory(upload: PendingImageUpload) {
  if (upload.directory === null) return
  await fs.rm(upload.directory, { recursive: true, force: true }).catch((error: unknown) => {
    logger.warn('Failed to remove an image upload', {
      error: error instanceof Error ? error.message : String(error),
    })
  })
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
 * Holds a slot for a new upload before anything is awaited, so parts that arrive together cannot
 * all pass the limit.
 */
function reserveUpload(uploadId: string) {
  if (uploads.size >= MAX_PENDING_IMAGE_UPLOADS) {
    throw new Error('Too many pasted images are being received at once. Try again.')
  }
  const upload: PendingImageUpload = { directory: null, receivedBytes: 0, busy: true, timer: null }
  uploads.set(uploadId, upload)
  return upload
}

/**
 * The directory is `resource-<uuid>`, a name the temp cleanup removes whole, so a part file the
 * Host never finished is swept a day later even when the Host stopped first.
 */
async function createUploadDirectory(upload: PendingImageUpload) {
  const directory = path.join(await ensureTempAttachmentsDirectory(), `resource-${randomUUID()}`)
  await fs.mkdir(directory, { mode: PRIVATE_ATTACHMENT_DIRECTORY_MODE })
  upload.directory = directory
  return directory
}

function refusalOf(upload: PendingImageUpload | undefined, offset: number, bytes: Uint8Array) {
  if (bytes.byteLength === 0) return 'A pasted image part is empty. Paste the image again.'
  if (bytes.byteLength > ATTACHMENT_IMAGE_UPLOAD_CHUNK_BYTES) {
    return 'A pasted image part is larger than one part may be.'
  }
  if (upload?.busy) return 'A pasted image part arrived before the one before it landed.'
  if ((upload?.receivedBytes ?? 0) !== offset) {
    return 'A pasted image part arrived out of order. Paste the image again.'
  }
  if (offset + bytes.byteLength > ATTACHMENT.MAX_IMAGE_SIZE_BYTES) {
    return 'The pasted image is larger than an image attachment may be.'
  }
  return null
}

/** Takes the upload a part belongs to, or starts one for a first part; a refused part ends it. */
async function takeUpload(uploadId: string, offset: number, bytes: Uint8Array) {
  const existing = uploads.get(uploadId)
  const refusal = refusalOf(existing, offset, bytes)
  if (refusal !== null) {
    if (existing) await endUpload(uploadId, existing)
    throw new Error(refusal)
  }
  if (existing) {
    // The idle clock stops while a part is written and starts again once it landed.
    if (existing.timer) clearTimeout(existing.timer)
    existing.timer = null
    existing.busy = true
    return existing
  }
  return reserveUpload(uploadId)
}

async function writePart(uploadId: string, offset: number, bytes: Uint8Array) {
  const upload = await takeUpload(uploadId, offset, bytes)
  try {
    const directory = upload.directory ?? (await createUploadDirectory(upload))
    await fs.writeFile(partPathOf(directory), bytes, {
      flag: offset === 0 ? 'wx' : 'a',
      mode: PRIVATE_ATTACHMENT_FILE_MODE,
    })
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
 * or past 100 MiB ends the upload and deletes what it received.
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
  dropUpload(uploadId, upload)
  return { directory, partPath: partPathOf(directory), sizeBytes: upload.receivedBytes }
}

export function resetImageUploadsForTests() {
  for (const [uploadId, upload] of uploads) dropUpload(uploadId, upload)
}
