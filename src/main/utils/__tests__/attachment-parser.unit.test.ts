import { ATTACHMENT } from '@shared/constants/resource-limits'
import { describe, expect, it } from 'vitest'
import type { AttachmentParseJob } from '../attachment-parser-job'
import { normalizeOdt, normalizeRtf, parseAttachment } from '../attachment-parser'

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
