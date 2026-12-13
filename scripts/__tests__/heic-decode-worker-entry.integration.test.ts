import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { resolveHeicDecoderFiles } from '../../src/main/utils/heic-decode-job'
import {
  convertHeicToAttachmentImage,
  heicDecodeWorkerFactory,
} from '../../src/main/utils/heic-image-conversion'
import { PARSER_PROBE_FIXTURES } from '../native-parser-probe'
import {
  assertHeicDecodeWorkerEntryDecodes,
  HEIC_PROBE_FILE,
  HEIC_PROBE_PIXELS,
} from '../native-wal-heic-probe'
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
  return readFile(path.resolve(...PARSER_PROBE_FIXTURES, HEIC_PROBE_FILE))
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

  // What packaged-app:smoke runs from app.asar, with the files resolved from the entry's directory.
  it('passes the packaged probe, and fails it on an image that is not the probe image', async () => {
    const files = resolveHeicDecoderFiles(path.join(outDir, 'index.js'))

    const maxPixels = HEIC_PROBE_PIXELS
    await assertHeicDecodeWorkerEntryDecodes(entryPath, {
      bytes: await heicFixture(),
      files,
      maxPixels,
    })
    await expect(
      assertHeicDecodeWorkerEntryDecodes(entryPath, {
        bytes: new Uint8Array([1, 2, 3]),
        files,
        maxPixels,
      }),
    ).rejects.toThrow('HEIC decode worker entry: expected an 8x8 image')
  })

  // A small file can declare a huge image: the dimensions are read before the pixels are allocated.
  it('refuses an image above the pixel limit before decoding it', async () => {
    const worker = new Worker(entryPath, {
      workerData: {
        bytes: await heicFixture(),
        files: resolveHeicDecoderFiles(path.join(outDir, 'index.js')),
        maxPixels: HEIC_PROBE_PIXELS - 1,
      },
    })
    const reply = await new Promise((resolve) => worker.once('message', resolve))
    await worker.terminate()

    expect(reply).toEqual({
      ok: false,
      error: `The HEIC image is 8x8, more than the ${String(HEIC_PROBE_PIXELS - 1)} pixels a HEIC attachment may have.`,
    })
  })

  // The entry transfers the pixels only when they sit in an ArrayBuffer of their own, and copies
  // them otherwise: this fails if a heic-decode or libheif upgrade moves them elsewhere.
  it('gets pixels from heic-decode in a buffer of their own, which the entry transfers', async () => {
    const files = resolveHeicDecoderFiles(path.join(outDir, 'index.js'))
    const load = createRequire(import.meta.url)
    const libheif: unknown = load(files.libheif)
    const decoderFactory: unknown = load(files.decoder)
    if (typeof libheif !== 'function' || typeof decoderFactory !== 'function') {
      throw new Error('heic-decode and libheif are not the functions the entry calls.')
    }
    const decoder: unknown = decoderFactory(libheif({ wasmBinary: await readFile(files.wasm) }))
    const one: unknown =
      typeof decoder === 'object' && decoder !== null ? Reflect.get(decoder, 'one') : undefined
    if (typeof one !== 'function') throw new Error('heic-decode has no one().')
    const image: unknown = await Reflect.apply(one, decoder, [{ buffer: await heicFixture() }])

    expect(image).toMatchObject({ data: expect.any(Uint8ClampedArray) })
    const data: unknown = Reflect.get(Object(image), 'data')
    if (!(data instanceof Uint8ClampedArray)) throw new Error('No pixels.')
    expect(data.buffer).toBeInstanceOf(ArrayBuffer)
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
