/**
 * The attachment parsers: DOCX, ODT, RTF, PDF and image OCR text, normalized and bounded. They run
 * in the parser worker (attachment-parser-worker-entry.ts), never on the main thread, and load each
 * parser package on first use.
 */
import fs from 'node:fs/promises'
import type { AttachmentParseJob, AttachmentParserKind } from '../../utils/attachment-parser-job'
import { OCR_ENGINE_MODE } from '../../utils/ocr-tesseract-worker'

const TRUNCATION_MARKER = '\n...[truncated]'
/** XML's five named entities; a Map, so a name such as `constructor` finds nothing. */
const NAMED_XML_ENTITIES: ReadonlyMap<string, string> = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
])
const HEXADECIMAL = 16
const DECIMAL = 10
/** `&#x`: XML writes a hexadecimal character reference with a lowercase `x` only. */
const HEXADECIMAL_PREFIX_LENGTH = 2
const OCR_CACHE_DIRECTORY_MODE = 0o700

function normalizeText(value: string, maxChars: number) {
  const trimmed = value.trim()
  if (trimmed.length <= maxChars) return trimmed
  return trimmed.slice(0, Math.max(0, maxChars - TRUNCATION_MARKER.length)) + TRUNCATION_MARKER
}

/**
 * XML's `Char` production: tab, line feed, carriage return, and the code points from U+0020 up
 * that are not surrogates, U+FFFE or U+FFFF. A reference to anything else is not well-formed.
 */
const XML_CHAR_RANGES: readonly (readonly [number, number])[] = [
  [0x9, 0xa],
  [0xd, 0xd],
  [0x20, 0xd7_ff],
  [0xe0_00, 0xff_fd],
  [0x1_00_00, 0x10_ff_ff],
]

function isXmlChar(codePoint: number) {
  return XML_CHAR_RANGES.some(([first, last]) => codePoint >= first && codePoint <= last)
}

/** The character a reference names, or nothing when it names no XML character. */
function codePointText(digits: string, radix: number) {
  const codePoint = Number.parseInt(digits, radix)
  return isXmlChar(codePoint) ? String.fromCodePoint(codePoint) : ''
}

function decodeXmlEntity(entity: string) {
  if (entity.startsWith('#x')) {
    return codePointText(entity.slice(HEXADECIMAL_PREFIX_LENGTH), HEXADECIMAL)
  }
  if (entity.startsWith('#')) return codePointText(entity.slice(1), DECIMAL)
  return NAMED_XML_ENTITIES.get(entity) ?? ''
}

/** Decimal references take decimal digits only, so `&#12ab;` is left as text, not read as `&#12;`. */
function decodeXmlEntities(value: string) {
  return value.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (_raw, entity: string) =>
    decodeXmlEntity(entity),
  )
}

export function normalizeOdt(content: string, maxChars: number) {
  return normalizeText(
    decodeXmlEntities(content.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' '),
    maxChars,
  )
}

export function normalizeRtf(raw: string, maxChars: number) {
  const withParagraphs = raw.replace(/\\par[d]?/g, '\n')
  const withoutHexEscapes = withParagraphs.replace(/\\'[0-9a-fA-F]{2}/g, '')
  const withoutControls = withoutHexEscapes.replace(/\\[a-z]+-?\d* ?/g, '')
  const withoutGroups = withoutControls.replace(/[{}]/g, '')
  const withoutIndentedBreaks = withoutGroups.replace(/\n\s+/g, '\n')
  return normalizeText(withoutIndentedBreaks.replace(/\n{3,}/g, '\n\n'), maxChars)
}

async function parseDocx(job: AttachmentParseJob, buffer: Buffer) {
  const mammoth = await import('mammoth')
  const result = await mammoth.extractRawText({ buffer })
  return normalizeText(result.value, job.maxExtractedTextChars)
}

async function parseOdt(job: AttachmentParseJob, buffer: Buffer) {
  const JSZip = (await import('jszip')).default
  const archive = await JSZip.loadAsync(buffer)
  const content = (await archive.file('content.xml')?.async('string')) ?? ''
  return normalizeOdt(content, job.maxExtractedTextChars)
}

async function parsePdf(job: AttachmentParseJob, buffer: Buffer) {
  const { extractText } = await import('unpdf')
  const result = await extractText(new Uint8Array(buffer), { mergePages: true })
  return normalizeText(result.text, job.maxExtractedTextChars)
}

/** Scales an image above the OCR pixel limit down to it, keeping its aspect ratio. */
async function ocrImage(job: AttachmentParseJob, buffer: Buffer) {
  const sharp = (await import('sharp')).default
  const image = sharp(buffer, { limitInputPixels: job.maxImagePixels })
  const { width, height } = await image.metadata()
  if (!width || !height) throw new Error('Image dimensions could not be determined safely.')
  const sourcePixels = width * height
  if (sourcePixels > job.maxImagePixels) throw new Error('Image exceeds the OCR pixel limit.')
  if (sourcePixels <= job.maxOcrImagePixels) return buffer
  const scale = Math.sqrt(job.maxOcrImagePixels / sourcePixels)
  return image
    .resize({
      fit: 'inside',
      height: Math.max(1, Math.floor(height * scale)),
      width: Math.max(1, Math.floor(width * scale)),
      withoutEnlargement: true,
    })
    .png()
    .toBuffer()
}

/** The OCR cache must be a private directory: tesseract.js reads language data from it. */
async function secureOcrCache(cachePath: string) {
  await fs.mkdir(cachePath, { recursive: true, mode: OCR_CACHE_DIRECTORY_MODE })
  const cacheStats = await fs.lstat(cachePath)
  if (!cacheStats.isDirectory() || cacheStats.isSymbolicLink()) {
    throw new Error('OCR cache path is not a secure directory.')
  }
  if (typeof process.getuid === 'function' && cacheStats.uid !== process.getuid()) {
    throw new Error('OCR cache directory is not owned by the current user.')
  }
  await fs.chmod(cachePath, OCR_CACHE_DIRECTORY_MODE)
}

async function parseImage(job: AttachmentParseJob, buffer: Buffer) {
  const ocrBuffer = await ocrImage(job, buffer)
  await secureOcrCache(job.ocrCachePath)
  const tesseract = await import('tesseract.js')
  // ocr-tesseract-worker-entry.ts, emitted beside this worker: it loads the cores packaging ships.
  const worker = await tesseract.createWorker('eng', OCR_ENGINE_MODE, {
    workerPath: job.ocrWorkerPath,
    cachePath: job.ocrCachePath,
  })
  try {
    const result = await worker.recognize(ocrBuffer)
    return normalizeText(result.data.text, job.maxExtractedTextChars)
  } finally {
    await worker.terminate()
  }
}

const PARSERS: Readonly<
  Record<AttachmentParserKind, (job: AttachmentParseJob, buffer: Buffer) => Promise<string>>
> = {
  docx: parseDocx,
  image: parseImage,
  odt: parseOdt,
  pdf: parsePdf,
  rtf: async (job, buffer) => normalizeRtf(buffer.toString('utf8'), job.maxExtractedTextChars),
}

export function parseAttachment(job: AttachmentParseJob) {
  return PARSERS[job.kind](job, Buffer.from(job.buffer))
}
