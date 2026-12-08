import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { ATTACHMENT } from '@shared/constants/resource-limits'
import { ATTACHMENT_IMAGE_UPLOAD_CHUNK_BYTES } from '@shared/types/host-ui-machine-channels/attachments'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const userData = vi.hoisted(() => ({ path: '' }))
vi.mock('../../desktop-shell/app-paths', () => ({
  appPaths: { userData: () => userData.path },
}))

const writeFailure = vi.hoisted(() => ({ next: false }))
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  const writeFile: typeof actual.writeFile = async (...args) => {
    if (writeFailure.next) {
      writeFailure.next = false
      throw new Error('disk full')
    }
    return actual.writeFile(...args)
  }
  return { ...actual, default: { ...actual, writeFile }, writeFile }
})

import {
  appendImageUploadPart,
  beginImageUpload,
  completeImageUpload,
  resetImageUploadsForTests,
} from '../attachment-image-upload'

const IDLE_MS = 2 * 60 * 1000
const PART = new Uint8Array([1, 2, 3])
/** Room for a few parts; each test that needs more says so. */
const TOTAL = 64

function uploadId(index: number) {
  return `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`
}

/** Begins an upload and sends its first part. */
async function startUpload(index: number, totalBytes = TOTAL) {
  beginImageUpload(uploadId(index), totalBytes)
  return appendImageUploadPart(uploadId(index), 0, PART)
}

async function uploadDirectories() {
  const entries = await fs.readdir(path.join(userData.path, 'temp-attachments')).catch(() => [])
  return entries.filter((entry) => entry.startsWith('resource-'))
}

describe('pasted image uploads', () => {
  beforeEach(async () => {
    userData.path = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-image-upload-'))
    writeFailure.next = false
  })

  afterEach(async () => {
    vi.useRealTimers()
    resetImageUploadsForTests()
    await fs.rm(userData.path, { recursive: true, force: true })
  })

  it('holds at most eight uploads, also when they begin together', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, (_, index) => startUpload(index)),
    )

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(8)
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(12)
    expect(await uploadDirectories()).toHaveLength(8)
  })

  it('frees the slot of a finished upload', async () => {
    const total = PART.byteLength * 2
    await Promise.all(Array.from({ length: 8 }, (_, index) => startUpload(index, total)))
    expect(() => beginImageUpload(uploadId(8), total)).toThrow('Too many')

    await completeImageUpload(uploadId(0), PART.byteLength, PART)

    expect(() => beginImageUpload(uploadId(8), total)).not.toThrow()
  })

  it.each([
    { reason: 'no size', totalBytes: 0 },
    { reason: 'a size that is not whole', totalBytes: 1.5 },
    {
      reason: 'more than the 100 MiB an image may be',
      totalBytes: ATTACHMENT.MAX_IMAGE_SIZE_BYTES + 1,
    },
  ])('refuses to begin an upload of $reason', ({ totalBytes }) => {
    expect(() => beginImageUpload(uploadId(1), totalBytes)).toThrow()
  })

  it('refuses to begin the same upload twice', () => {
    beginImageUpload(uploadId(1), TOTAL)

    expect(() => beginImageUpload(uploadId(1), TOTAL)).toThrow('already begun')
  })

  it('refuses a part of an upload that never began', async () => {
    await expect(appendImageUploadPart(uploadId(1), 0, PART)).rejects.toThrow('has not begun')
    expect(await uploadDirectories()).toEqual([])
  })

  it('drops an upload no part reached for two minutes, with what it received', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await startUpload(1)
    expect(await uploadDirectories()).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(IDLE_MS)
    await vi.waitFor(async () => expect(await uploadDirectories()).toEqual([]))

    // The next part finds no upload to continue.
    await expect(appendImageUploadPart(uploadId(1), PART.byteLength, PART)).rejects.toThrow(
      'has not begun',
    )
  })

  it('drops an upload that began but whose first part never came', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    beginImageUpload(uploadId(1), TOTAL)

    await vi.advanceTimersByTimeAsync(IDLE_MS)

    expect(() => beginImageUpload(uploadId(1), TOTAL)).not.toThrow()
  })

  it('refuses an empty part, so no part keeps an upload alive without sending bytes', async () => {
    await startUpload(1)

    await expect(
      appendImageUploadPart(uploadId(1), PART.byteLength, new Uint8Array(0)),
    ).rejects.toThrow('empty')

    expect(await uploadDirectories()).toEqual([])
  })

  it.each([
    { reason: 'an overlapping part', offset: 1 },
    { reason: 'a part past the end', offset: PART.byteLength + 1 },
  ])('ends the upload on $reason and deletes what it received', async ({ offset }) => {
    await startUpload(1)

    await expect(appendImageUploadPart(uploadId(1), offset, PART)).rejects.toThrow('out of order')

    expect(await uploadDirectories()).toEqual([])
    await expect(appendImageUploadPart(uploadId(1), PART.byteLength, PART)).rejects.toThrow(
      'has not begun',
    )
  })

  it('ends the upload on a part larger than one part may be', async () => {
    await startUpload(1, ATTACHMENT.MAX_IMAGE_SIZE_BYTES)

    await expect(
      appendImageUploadPart(
        uploadId(1),
        PART.byteLength,
        new Uint8Array(ATTACHMENT_IMAGE_UPLOAD_CHUNK_BYTES + 1),
      ),
    ).rejects.toThrow('larger than one part')

    expect(await uploadDirectories()).toEqual([])
  })

  it('ends an upload whose part goes past the size it began with', async () => {
    await startUpload(1, PART.byteLength + 2)

    await expect(appendImageUploadPart(uploadId(1), PART.byteLength, PART)).rejects.toThrow(
      'past the size its upload began with',
    )

    expect(await uploadDirectories()).toEqual([])
  })

  it('ends an upload completed before all of it arrived', async () => {
    await startUpload(1, PART.byteLength * 3)

    await expect(completeImageUpload(uploadId(1), PART.byteLength, PART)).rejects.toThrow(
      'before all of it arrived',
    )

    expect(await uploadDirectories()).toEqual([])
  })

  it('deletes what it received when writing a part fails', async () => {
    await startUpload(1)
    writeFailure.next = true

    await expect(appendImageUploadPart(uploadId(1), PART.byteLength, PART)).rejects.toThrow(
      'disk full',
    )

    expect(await uploadDirectories()).toEqual([])
    await expect(appendImageUploadPart(uploadId(1), PART.byteLength, PART)).rejects.toThrow(
      'has not begun',
    )
  })

  it('hands over the finished file with every byte in order', async () => {
    await startUpload(1, PART.byteLength + 1)

    const completed = await completeImageUpload(uploadId(1), PART.byteLength, new Uint8Array([4]))

    expect(completed.sizeBytes).toBe(4)
    expect([...(await fs.readFile(completed.partPath))]).toEqual([1, 2, 3, 4])
  })
})
