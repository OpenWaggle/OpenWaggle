import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { ATTACHMENT } from '@shared/constants/resource-limits'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AttachmentParseJob } from '../../../utils/attachment-parser-job'
import { normalizeOdt, normalizeRtf, parseAttachment } from '../attachment-parser'
import { OCR_ENGINE_MODE } from '../../../utils/ocr-tesseract-worker'

function job(kind: AttachmentParseJob['kind'], buffer: Uint8Array) {
  return {
    kind,
    buffer,
    maxExtractedTextChars: ATTACHMENT.MAX_EXTRACTED_TEXT_CHARS,
    maxImagePixels: ATTACHMENT.MAX_IMAGE_PIXELS,
    maxOcrImagePixels: ATTACHMENT.MAX_OCR_IMAGE_PIXELS,
    ocrCachePath: '/unused/ocr-cache',
    ocrWorkerPath: '/unused/ocr-tesseract-worker-entry.js',
  } satisfies AttachmentParseJob
}

describe('attachment parsers', () => {
  it('extracts RTF paragraphs without control words, groups or hex escapes', async () => {
    await expect(
      parseAttachment(job('rtf', Buffer.from("{\\rtf1\\ansi Hello\\'e9\\par world}"))),
    ).resolves.toBe('Hello\nworld')
  })

  it("extracts an ODT's text with its XML entities decoded", async () => {
    const JSZip = (await import('jszip')).default
    const archive = new JSZip()
    archive.file('content.xml', '<text:p>Fish &amp; chips &#x2014; &#169; &lt;3</text:p>')
    const buffer = await archive.generateAsync({ type: 'nodebuffer' })

    await expect(parseAttachment(job('odt', buffer))).resolves.toBe('Fish & chips \u2014 \u00a9 <3')
  })

  it('drops a character reference past the last Unicode code point instead of failing the parse', () => {
    expect(normalizeOdt('<text:p>a&#x110000;b&#99999999;c&#x10FFFF;</text:p>', 64)).toBe(
      'abc\u{10FFFF}',
    )
  })

  it('drops a reference to a code point XML does not allow in text', () => {
    // NUL, a C0 control, both surrogate ends, and the two noncharacters XML excludes.
    expect(
      normalizeOdt('<text:p>a&#0;b&#x1;c&#xD800;d&#xDFFF;e&#xFFFE;f&#65535;g&#9;h</text:p>', 64),
    ).toBe('abcdefg h')
  })

  it('leaves a malformed character reference as text instead of reading part of it', () => {
    // A decimal reference has decimal digits only, and XML writes hexadecimal with a lowercase x.
    expect(normalizeOdt('<text:p>a&#12ab;b&#X41;c&#x41;</text:p>', 64)).toBe('a&#12ab;b&#X41;cA')
  })

  it("drops a named entity XML does not define, even one an object's prototype has", () => {
    expect(normalizeOdt('<text:p>a&constructor;b&toString;c&nbsp;d</text:p>', 64)).toBe('abcd')
  })

  it('bounds expanded text and marks the cut', () => {
    const odt = normalizeOdt(`<text:p>${'expanded &amp; content '.repeat(100)}</text:p>`, 64)
    const rtf = normalizeRtf(`{\\rtf1 ${'word '.repeat(100)}}`, 64)

    for (const text of [odt, rtf]) {
      expect(text.length).toBeLessThanOrEqual(64)
      expect(text.endsWith('...[truncated]')).toBe(true)
    }
    expect(odt).toContain('expanded & content')
  })
})

const PARSER_PACKAGES = ['jszip', 'mammoth', 'sharp', 'tesseract.js', 'unpdf'] as const

/** Records each parser package the parsers import, standing in for tesseract.js. */
async function parserWithRecordedImports() {
  vi.resetModules()
  const imported: string[] = []
  const recognized: Buffer[] = []
  const createWorker = vi.fn(async (_language: string, _mode: number, _options: object) => ({
    recognize: async (image: Buffer) => {
      recognized.push(image)
      return { data: { text: '  recognized text \n' } }
    },
    terminate: vi.fn(async () => undefined),
  }))
  for (const name of PARSER_PACKAGES) {
    vi.doMock(name, async (importOriginal) => {
      imported.push(name)
      return name === 'tesseract.js' ? { createWorker } : importOriginal()
    })
  }
  const parser = await import('../attachment-parser')
  return { parser, imported, recognized, createWorker }
}

async function png(width: number, height: number) {
  const sharp = (await import('sharp')).default
  return sharp({ create: { width, height, channels: 3, background: '#ffffff' } })
    .png()
    .toBuffer()
}

describe('the parsers in the worker', () => {
  let cacheRoot = ''

  beforeEach(async () => {
    cacheRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'attachment-parser-cache-'))
  })

  afterEach(async () => {
    for (const name of PARSER_PACKAGES) vi.doUnmock(name)
    vi.resetModules()
    vi.restoreAllMocks()
    await fs.rm(cacheRoot, { recursive: true, force: true })
  })

  function imageJob(buffer: Buffer, change: Partial<AttachmentParseJob> = {}) {
    return { ...job('image', buffer), ocrCachePath: path.join(cacheRoot, 'ocr'), ...change }
  }

  it('loads a parser package only when a job needs it', async () => {
    const { parser, imported } = await parserWithRecordedImports()

    await parser.parseAttachment(job('rtf', Buffer.from('{\\rtf1 Plain}')))

    expect(imported).toEqual([])
  })

  it('scales an image above the OCR pixel limit down, then reads it with the OCR worker entry', async () => {
    // Made before the imports are recorded, so only the parser's own imports are.
    const image = await png(40, 20)
    const { parser, imported, recognized, createWorker } = await parserWithRecordedImports()
    const ocrCachePath = path.join(cacheRoot, 'ocr')

    await expect(parser.parseAttachment(imageJob(image, { maxOcrImagePixels: 200 }))).resolves.toBe(
      'recognized text',
    )

    expect(imported).toEqual(['sharp', 'tesseract.js'])
    expect(createWorker).toHaveBeenCalledWith('eng', OCR_ENGINE_MODE, {
      workerPath: '/unused/ocr-tesseract-worker-entry.js',
      cachePath: ocrCachePath,
    })
    const sharp = (await import('sharp')).default
    const { width, height } = await sharp(recognized[0]).metadata()
    expect({ width, height }).toEqual({ width: 20, height: 10 })
  })

  it('reads an image within the OCR pixel limit as it is', async () => {
    const { parser, recognized } = await parserWithRecordedImports()
    const image = await png(4, 2)

    await parser.parseAttachment(imageJob(image))

    expect(recognized).toEqual([image])
  })

  it('refuses an image above the pixel limit before reading it', async () => {
    const { parser, createWorker } = await parserWithRecordedImports()

    await expect(
      parser.parseAttachment(imageJob(await png(40, 20), { maxImagePixels: 100 })),
    ).rejects.toThrow('pixel limit')
    expect(createWorker).not.toHaveBeenCalled()
  })

  // POSIX only: Windows has no file mode bits or uid, and its symlinks need a privilege.
  it.skipIf(process.platform === 'win32')(
    'keeps the OCR cache a private directory of its own',
    async () => {
      const { parser, createWorker } = await parserWithRecordedImports()
      const ocrCachePath = path.join(cacheRoot, 'ocr')

      await parser.parseAttachment(imageJob(await png(4, 2)))
      expect((await fs.stat(ocrCachePath)).mode & 0o777).toBe(0o700)

      const linked = path.join(cacheRoot, 'linked')
      await fs.symlink(ocrCachePath, linked)
      await expect(
        parser.parseAttachment(imageJob(await png(4, 2), { ocrCachePath: linked })),
      ).rejects.toThrow('OCR cache path is not a secure directory.')

      vi.spyOn(process, 'getuid').mockReturnValue(process.getuid?.() === 0 ? 1 : 0)
      await expect(parser.parseAttachment(imageJob(await png(4, 2)))).rejects.toThrow(
        'OCR cache directory is not owned by the current user.',
      )
      expect(createWorker).toHaveBeenCalledTimes(1)
    },
  )
})
