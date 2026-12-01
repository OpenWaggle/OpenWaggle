import { randomFillSync } from 'node:crypto'
import { EventEmitter } from 'node:events'
import path from 'node:path'
import { PI_PROMPT_IMAGE_DEFAULTS } from '@shared/constants/prompt-image'
import { ATTACHMENT } from '@shared/constants/resource-limits'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isHeicDecodeJob, type HeicDecodeJob } from '../heic-decode-job'
import {
  base64ByteLength,
  convertHeicToAttachmentImage,
  encodePromptImage,
  heicDecodeWorkerFactory,
  type HeicDecodeWorkerFactory,
  isHeicImageMimeType,
} from '../heic-image-conversion'

/**
 * A decode worker that answers with `reply`, or never when it is undefined. The real entry, built,
 * decodes a real HEIC in scripts/__tests__/heic-decode-worker-entry.integration.test.ts.
 */
class FakeDecodeWorker extends EventEmitter {
  readonly terminate = vi.fn(async () => 0)

  constructor(reply?: unknown) {
    super()
    if (reply !== undefined) queueMicrotask(() => this.emit('message', reply))
  }
}

function decodedBy(worker: FakeDecodeWorker) {
  const jobs: HeicDecodeJob[] = []
  const factory: HeicDecodeWorkerFactory = (job) => {
    jobs.push(job)
    return worker
  }
  return { factory, jobs }
}

function convert(factory: HeicDecodeWorkerFactory) {
  return convertHeicToAttachmentImage(
    { bytes: new Uint8Array([1, 2, 3]), fileName: 'IMG_4521.HEIC' },
    factory,
  )
}

afterEach(() => {
  vi.useRealTimers()
})

/** Pixels a JPEG cannot compress away, so the encoder has to shrink to fit. */
function noisyPhoto(width: number, height: number) {
  const data = new Uint8ClampedArray(width * height * 4)
  randomFillSync(data)
  return { data, width, height }
}

describe('isHeicImageMimeType', () => {
  it.each(['image/heic', 'image/heif', 'image/heic-sequence', 'IMAGE/HEIC; codecs=hevc'])(
    'recognizes %s',
    (mimeType) => {
      expect(isHeicImageMimeType(mimeType)).toBe(true)
    },
  )

  it.each(['image/png', 'image/jpeg', 'image/webp', 'text/plain'])(
    'leaves %s alone',
    (mimeType) => {
      expect(isHeicImageMimeType(mimeType)).toBe(false)
    },
  )
})

describe('convertHeicToAttachmentImage', () => {
  it('encodes the pixels the worker decoded into a JPEG named after the file it came from', async () => {
    const worker = new FakeDecodeWorker({
      ok: true,
      data: new Uint8ClampedArray(8 * 8 * 4),
      width: 8,
      height: 8,
    })
    const { factory, jobs } = decodedBy(worker)

    const converted = await convert(factory)

    expect(converted.mimeType).toBe('image/jpeg')
    expect(converted.fileName).toBe('IMG_4521.jpg')
    expect(Array.from(converted.bytes.subarray(0, 2))).toEqual([0xff, 0xd8])
    expect(jobs).toHaveLength(1)
    expect(isHeicDecodeJob(jobs[0])).toBe(true)
    expect(Array.from(jobs[0]?.bytes ?? [])).toEqual([1, 2, 3])
    expect(worker.terminate).toHaveBeenCalled()
  })

  it('rejects with the error the worker reports', async () => {
    const { factory } = decodedBy(
      new FakeDecodeWorker({ ok: false, error: 'input buffer is not a HEIC image' }),
    )

    await expect(convert(factory)).rejects.toThrow('input buffer is not a HEIC image')
  })

  it('rejects a reply that is not a decode result', async () => {
    const { factory } = decodedBy(new FakeDecodeWorker({ ok: true, data: [1, 2, 3, 4] }))

    await expect(convert(factory)).rejects.toThrow('The HEIC decoder returned an invalid response.')
  })

  it('rejects an image with no pixels', async () => {
    const { factory } = decodedBy(
      new FakeDecodeWorker({ ok: true, data: new Uint8ClampedArray(0), width: 0, height: 0 }),
    )

    await expect(convert(factory)).rejects.toThrow('The image has no pixels to attach.')
  })

  it('rejects when the worker exits before it answers', async () => {
    const worker = new FakeDecodeWorker()
    const { factory } = decodedBy(worker)
    const converted = convert(factory)
    queueMicrotask(() => worker.emit('exit', 1))

    await expect(converted).rejects.toThrow(
      'The HEIC decoder exited with code 1 before it answered.',
    )
  })

  it('rejects when the decode entry file is missing, as the real Worker reports it', async () => {
    const missing = path.join(import.meta.dirname, 'missing-heic-decode-worker-entry.js')

    await expect(convert(heicDecodeWorkerFactory(missing))).rejects.toThrow()
  })

  it('stops a decode that runs past its deadline', async () => {
    vi.useFakeTimers()
    const worker = new FakeDecodeWorker()
    const { factory } = decodedBy(worker)
    const converted = convert(factory)
    const rejected = expect(converted).rejects.toThrow(
      'Decoding the HEIC image took longer than 60 s.',
    )

    await vi.advanceTimersByTimeAsync(60_000)

    await rejected
    expect(worker.terminate).toHaveBeenCalled()
  })

  // The decode limit copies sharp's default input limit, which the JPEG encode applies: an upgrade
  // that changes it must change the limit too.
  it("limits HEIC decodes to sharp's default input limit", async () => {
    const sharp = (await import('sharp')).default
    const encode = sharp(Buffer.alloc(4), {
      raw: { width: 1, height: 1, channels: 4 },
    })

    expect(Reflect.get(Reflect.get(encode, 'options'), 'input')).toMatchObject({
      limitInputPixels: ATTACHMENT.MAX_HEIC_IMAGE_PIXELS,
    })
  })

  it('starts the decode entry by path with the job as its workerData', async () => {
    vi.resetModules()
    const started: { entryPath: string; workerData: unknown }[] = []
    vi.doMock('node:worker_threads', () => ({
      Worker: class extends FakeDecodeWorker {
        constructor(entryPath: string, options: { readonly workerData: unknown }) {
          super({ ok: false, error: 'stopped' })
          started.push({ entryPath, workerData: options.workerData })
        }
      },
    }))
    try {
      const conversion = await import('../heic-image-conversion')
      const entryPath = path.join('/app', 'out', 'main', 'heic-decode-worker-entry.js')

      await expect(
        conversion.convertHeicToAttachmentImage(
          { bytes: new Uint8Array([1]), fileName: 'photo.heic' },
          conversion.heicDecodeWorkerFactory(entryPath),
        ),
      ).rejects.toThrow('stopped')

      expect(started).toHaveLength(1)
      expect(started[0]?.entryPath).toBe(entryPath)
      expect(isHeicDecodeJob(started[0]?.workerData)).toBe(true)
      // sharp's own input limit: a HEIC that converted before, a 48 MP phone photo included, still does.
      expect(started[0]?.workerData).toMatchObject({ maxPixels: ATTACHMENT.MAX_HEIC_IMAGE_PIXELS })
    } finally {
      vi.doUnmock('node:worker_threads')
      vi.resetModules()
    }
  })
})

describe('encodePromptImage', () => {
  it('fits a phone-sized photo inside Pi\u2019s inline image budget', async () => {
    const encoded = await encodePromptImage(noisyPhoto(4032, 3024))

    expect(base64ByteLength(encoded.byteLength)).toBeLessThan(
      PI_PROMPT_IMAGE_DEFAULTS.MAX_BASE64_BYTES,
    )
    expect(encoded.byteLength).toBeLessThan(PI_PROMPT_IMAGE_DEFAULTS.MAX_DIMENSION * 1024)
  })

  it('leaves an image smaller than the budget at its own size', async () => {
    const encoded = await encodePromptImage(noisyPhoto(64, 48))

    expect(base64ByteLength(encoded.byteLength)).toBeLessThan(
      PI_PROMPT_IMAGE_DEFAULTS.MAX_BASE64_BYTES,
    )
    expect(Array.from(encoded.subarray(0, 2))).toEqual([0xff, 0xd8])
  })
})
