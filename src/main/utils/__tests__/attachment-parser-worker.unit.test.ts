import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import { ATTACHMENT } from '@shared/constants/resource-limits'
import { describe, expect, it, vi } from 'vitest'
import { isAttachmentParseJob } from '../attachment-parser-job'
import { runAttachmentParserWorker } from '../attachment-parser-worker'
import { OCR_TESSERACT_WORKER_FILE_NAME } from '../ocr-tesseract-worker'

/** A parser worker that answers with `reply`, or never when it is undefined. */
class FakeParserWorker extends EventEmitter {
  readonly terminate = vi.fn(async () => 0)

  constructor(reply?: unknown) {
    super()
    if (reply !== undefined) queueMicrotask(() => this.emit('message', reply))
  }
}

describe('attachment parser worker', () => {
  it('ships every dynamically loaded parser as a production dependency', () => {
    const packageSource = fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')
    const dependenciesStart = packageSource.indexOf('"dependencies"')
    const developmentDependenciesStart = packageSource.indexOf('"devDependencies"')

    for (const packageName of ['jszip', 'mammoth', 'sharp', 'tesseract.js', 'unpdf']) {
      const dependencyPosition = packageSource.indexOf(`"${packageName}"`, dependenciesStart)
      expect(dependencyPosition).toBeGreaterThan(dependenciesStart)
      expect(dependencyPosition).toBeLessThan(developmentDependenciesStart)
    }
  })

  // #497: the parser worker starts tesseract.js with the OCR worker entry the main build emits
  // beside it; packaged-ocr-core.integration.test.ts runs that entry, built, against the package.
  it('starts the parser entry by path with a valid job naming the OCR entry beside it', async () => {
    vi.resetModules()
    const started: { entryPath: string; workerData: unknown }[] = []
    vi.doMock('node:worker_threads', () => ({
      Worker: class extends FakeParserWorker {
        constructor(entryPath: string, options: { readonly workerData: unknown }) {
          super({ ok: true, text: 'parsed' })
          started.push({ entryPath, workerData: options.workerData })
        }
      },
    }))
    try {
      const parser = await import('../attachment-parser-worker')
      const entryPath = path.join('/app', 'out', 'main', 'attachment-parser-worker-entry.js')

      await expect(
        parser.runAttachmentParserWorker(
          { kind: 'image', buffer: Buffer.from('png') },
          new AbortController().signal,
          parser.attachmentParserWorkerFactory(entryPath),
        ),
      ).resolves.toBe('parsed')

      expect(started).toHaveLength(1)
      expect(started[0]?.entryPath).toBe(entryPath)
      expect(isAttachmentParseJob(started[0]?.workerData)).toBe(true)
      expect(started[0]?.workerData).toMatchObject({
        kind: 'image',
        maxExtractedTextChars: ATTACHMENT.MAX_EXTRACTED_TEXT_CHARS,
        ocrWorkerPath: path.join('/app', 'out', 'main', OCR_TESSERACT_WORKER_FILE_NAME),
      })
    } finally {
      vi.doUnmock('node:worker_threads')
      vi.resetModules()
    }
  })

  it('rejects with the error the worker reports', async () => {
    await expect(
      runAttachmentParserWorker(
        { kind: 'pdf', buffer: Buffer.from('not-a-pdf') },
        new AbortController().signal,
        () => new FakeParserWorker({ ok: false, error: 'Invalid PDF structure.' }),
      ),
    ).rejects.toThrow('Invalid PDF structure.')
  })

  it('rejects a reply that is not a parser result', async () => {
    await expect(
      runAttachmentParserWorker(
        { kind: 'rtf', buffer: Buffer.from('{\\rtf1}') },
        new AbortController().signal,
        () => new FakeParserWorker({ text: 'no ok field' }),
      ),
    ).rejects.toThrow('invalid response')
  })

  it('terminates through the abort boundary before parser work can outlive its slot', async () => {
    const worker = new FakeParserWorker()
    const controller = new AbortController()
    const parsing = runAttachmentParserWorker(
      { kind: 'pdf', buffer: Buffer.from('not-a-pdf') },
      controller.signal,
      () => worker,
    )

    controller.abort()

    await expect(parsing).rejects.toThrow('exceeded')
    expect(worker.terminate).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['an unknown kind', { kind: 'exe' }],
    ['a buffer that is not bytes', { buffer: 'text' }],
    ['a missing OCR entry path', { ocrWorkerPath: undefined }],
    ['a limit that is not a number', { maxImagePixels: '1' }],
    ['a limit that is not a count', { maxOcrImagePixels: Number.NaN }],
    ['a limit of zero', { maxExtractedTextChars: 0 }],
    ['an empty cache path', { ocrCachePath: '' }],
  ])('refuses a parse job with %s', (_case, change) => {
    const valid = {
      kind: 'pdf',
      buffer: new Uint8Array([1]),
      maxExtractedTextChars: 1,
      maxImagePixels: 1,
      maxOcrImagePixels: 1,
      ocrCachePath: '/cache',
      ocrWorkerPath: '/ocr.js',
    }

    expect(isAttachmentParseJob(valid)).toBe(true)
    expect(isAttachmentParseJob({ ...valid, ...change })).toBe(false)
  })
})
