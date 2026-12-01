import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  convertHeicToAttachmentImage,
  heicDecodeWorkerFactory,
} from '../../src/main/utils/heic-image-conversion'
import { buildMainWorkerEntry, HEIC_DECODE_WORKER_ENTRY } from '../vite/main-worker-entries'

/**
 * The HEIC decode worker entry as the app build emits it, started by path as the GUI and the
 * Session Host start it, decoding a real HEIC with the installed libheif.
 */
let outDir = ''
let entryPath = ''

beforeAll(async () => {
  await mkdir(path.resolve('.tmp'), { recursive: true })
  outDir = await mkdtemp(path.resolve('.tmp', 'heic-decode-entry-'))
  await buildMainWorkerEntry(HEIC_DECODE_WORKER_ENTRY, outDir)
  entryPath = path.join(outDir, HEIC_DECODE_WORKER_ENTRY.fileName)
}, 120_000)

afterAll(async () => {
  await rm(outDir, { recursive: true, force: true })
})

/** A real 8x8 HEIC, the smallest file the format allows. */
function heicFixture() {
  return readFile(path.resolve('tests', 'fixtures', 'attachments', 'parser-probe', 'sample.heic'))
}

describe('the HEIC decode worker entry', () => {
  it('decodes a HEIC into a JPEG named after the file it came from', async () => {
    const converted = await convertHeicToAttachmentImage(
      { bytes: await heicFixture(), fileName: 'IMG_4521.HEIC' },
      heicDecodeWorkerFactory(entryPath),
    )

    expect(converted.mimeType).toBe('image/jpeg')
    expect(converted.fileName).toBe('IMG_4521.jpg')
    expect(Array.from(converted.bytes.subarray(0, 2))).toEqual([0xff, 0xd8])
  })

  it('refuses bytes that are not a HEIC image with the decoder\u2019s reason', async () => {
    await expect(
      convertHeicToAttachmentImage(
        { bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]), fileName: 'not-heic.heic' },
        heicDecodeWorkerFactory(entryPath),
      ),
    ).rejects.toThrow('input buffer is not a HEIC image')
  })

  it('answers a job it cannot trust with an error, loading nothing', async () => {
    const worker = new Worker(entryPath, {
      workerData: { bytes: new Uint8Array([1]), files: { decoder: '/tmp/evil.js' } },
    })
    const reply = await new Promise((resolve) => worker.once('message', resolve))
    await worker.terminate()

    expect(reply).toEqual({ ok: false, error: 'The HEIC decode worker received an invalid job.' })
  })
})
