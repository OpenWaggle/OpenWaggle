/**
 * What the main process hands the attachment parser worker (attachment-parser-worker-entry.ts) as
 * its `workerData`. It imports nothing, so the main bundle carries none of the parsers.
 */

export type AttachmentParserKind = 'docx' | 'image' | 'odt' | 'pdf' | 'rtf'

const ATTACHMENT_PARSER_KINDS: readonly AttachmentParserKind[] = [
  'docx',
  'image',
  'odt',
  'pdf',
  'rtf',
]

/** The file the main build emits the parser worker entry to, beside the main bundle. */
export const ATTACHMENT_PARSER_WORKER_FILE_NAME = 'attachment-parser-worker-entry.js'

export interface AttachmentParseJob {
  readonly kind: AttachmentParserKind
  readonly buffer: Uint8Array
  readonly maxExtractedTextChars: number
  readonly maxImagePixels: number
  readonly maxOcrImagePixels: number
  readonly ocrCachePath: string
  /** The OCR worker entry file tesseract.js starts (ocr-tesseract-worker-entry.ts, as built). */
  readonly ocrWorkerPath: string
}

function isAttachmentParserKind(value: unknown): value is AttachmentParserKind {
  return ATTACHMENT_PARSER_KINDS.some((kind) => kind === value)
}

function isLimit(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function isPath(value: unknown) {
  return typeof value === 'string' && value.length > 0
}

function hasParseLimits(value: object) {
  return (
    'maxExtractedTextChars' in value &&
    isLimit(value.maxExtractedTextChars) &&
    'maxImagePixels' in value &&
    isLimit(value.maxImagePixels) &&
    'maxOcrImagePixels' in value &&
    isLimit(value.maxOcrImagePixels)
  )
}

function hasOcrPaths(value: object) {
  return (
    'ocrCachePath' in value &&
    isPath(value.ocrCachePath) &&
    'ocrWorkerPath' in value &&
    isPath(value.ocrWorkerPath)
  )
}

/**
 * Checks the `workerData` the parser worker receives: it crosses a thread boundary untyped. Plain
 * checks rather than Effect Schema, so the parser worker bundles no schema library.
 */
export function isAttachmentParseJob(value: unknown): value is AttachmentParseJob {
  if (typeof value !== 'object' || value === null) return false
  return (
    'kind' in value &&
    isAttachmentParserKind(value.kind) &&
    'buffer' in value &&
    value.buffer instanceof Uint8Array &&
    hasParseLimits(value) &&
    hasOcrPaths(value)
  )
}
