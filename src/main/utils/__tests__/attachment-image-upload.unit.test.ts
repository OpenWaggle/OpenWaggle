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
  completeImageUpload,
  resetImageUploadsForTests,
} from '../attachment-image-upload'

const IDLE_MS = 2 * 60 * 1000
const PART = new Uint8Array([1, 2, 3])

function uploadId(index: number) {
  return `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`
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

  it('holds at most eight uploads, also when their first parts arrive together', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, (_, index) => appendImageUploadPart(uploadId(index), 0, PART)),
    )

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(8)
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(12)
    expect(await uploadDirectories()).toHaveLength(8)
  })

  it('frees the slot of a finished upload', async () => {
    await Promise.all(
      Array.from({ length: 8 }, (_, index) => appendImageUploadPart(uploadId(index), 0, PART)),
    )
    await expect(appendImageUploadPart(uploadId(8), 0, PART)).rejects.toThrow('Too many')

    await completeImageUpload(uploadId(0), PART.byteLength, PART)

    await expect(appendImageUploadPart(uploadId(8), 0, PART)).resolves.toEqual({
      receivedBytes: PART.byteLength,
    })
  })

  it('drops an upload no part reached for two minutes, with what it received', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await appendImageUploadPart(uploadId(1), 0, PART)
    expect(await uploadDirectories()).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(IDLE_MS)
    await vi.waitFor(async () => expect(await uploadDirectories()).toEqual([]))

    // The next part finds no upload to continue.
    await expect(appendImageUploadPart(uploadId(1), PART.byteLength, PART)).rejects.toThrow(
      'out of order',
    )
  })

  it('refuses an empty part, so no part keeps an upload alive without sending bytes', async () => {
    await appendImageUploadPart(uploadId(1), 0, PART)

    await expect(
      appendImageUploadPart(uploadId(1), PART.byteLength, new Uint8Array(0)),
    ).rejects.toThrow('empty')

    expect(await uploadDirectories()).toEqual([])
    await expect(appendImageUploadPart(uploadId(2), 0, new Uint8Array(0))).rejects.toThrow('empty')
    expect(await uploadDirectories()).toEqual([])
  })

  it.each([
    { reason: 'an overlapping part', offset: 1 },
    { reason: 'a part past the end', offset: PART.byteLength + 1 },
  ])('ends the upload on $reason and deletes what it received', async ({ offset }) => {
    await appendImageUploadPart(uploadId(1), 0, PART)

    await expect(appendImageUploadPart(uploadId(1), offset, PART)).rejects.toThrow('out of order')

    expect(await uploadDirectories()).toEqual([])
    await expect(appendImageUploadPart(uploadId(1), PART.byteLength, PART)).rejects.toThrow(
      'out of order',
    )
  })

  it('ends the upload on a part larger than one part may be', async () => {
    await appendImageUploadPart(uploadId(1), 0, PART)

    await expect(
      appendImageUploadPart(
        uploadId(1),
        PART.byteLength,
        new Uint8Array(ATTACHMENT_IMAGE_UPLOAD_CHUNK_BYTES + 1),
      ),
    ).rejects.toThrow('larger than one part')

    expect(await uploadDirectories()).toEqual([])
  })

  it('ends an upload that would grow past the 100 MiB an image may be', async () => {
    const chunk = new Uint8Array(ATTACHMENT_IMAGE_UPLOAD_CHUNK_BYTES)
    const fullParts = ATTACHMENT.MAX_IMAGE_SIZE_BYTES / ATTACHMENT_IMAGE_UPLOAD_CHUNK_BYTES
    for (let part = 0; part < fullParts; part += 1) {
      await appendImageUploadPart(uploadId(1), part * chunk.byteLength, chunk)
    }

    await expect(
      appendImageUploadPart(uploadId(1), ATTACHMENT.MAX_IMAGE_SIZE_BYTES, new Uint8Array(1)),
    ).rejects.toThrow('larger than an image attachment may be')

    expect(await uploadDirectories()).toEqual([])
  })

  it('deletes what it received when writing a part fails', async () => {
    await appendImageUploadPart(uploadId(1), 0, PART)
    writeFailure.next = true

    await expect(appendImageUploadPart(uploadId(1), PART.byteLength, PART)).rejects.toThrow(
      'disk full',
    )

    expect(await uploadDirectories()).toEqual([])
    await expect(appendImageUploadPart(uploadId(1), PART.byteLength, PART)).rejects.toThrow(
      'out of order',
    )
  })

  it('hands over the finished file with every byte in order', async () => {
    await appendImageUploadPart(uploadId(1), 0, PART)

    const completed = await completeImageUpload(uploadId(1), PART.byteLength, new Uint8Array([4]))

    expect(completed.sizeBytes).toBe(4)
    expect([...(await fs.readFile(completed.partPath))]).toEqual([1, 2, 3, 4])
  })
})
