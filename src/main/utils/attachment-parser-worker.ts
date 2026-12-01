import os from 'node:os'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import { ATTACHMENT } from '@shared/constants/resource-limits'
import { attachmentExtractionTimeoutError } from './attachment-extraction-scheduler'
import {
  ATTACHMENT_PARSER_WORKER_FILE_NAME,
  type AttachmentParseJob,
  type AttachmentParserKind,
} from './attachment-parser-job'
import { OCR_TESSERACT_WORKER_FILE_NAME } from './ocr-tesseract-worker'

interface ParserWorkerMessage {
  readonly ok: boolean
  readonly text?: string
  readonly error?: string
}

export interface AttachmentParserWorkerPort {
  once(event: 'message', listener: (message: unknown) => void): this
  once(event: 'error', listener: (error: Error) => void): this
  once(event: 'exit', listener: (code: number) => void): this
  off(event: 'message', listener: (message: unknown) => void): this
  off(event: 'error', listener: (error: Error) => void): this
  off(event: 'exit', listener: (code: number) => void): this
  terminate(): Promise<number>
}

type ParserWorkerFactory = (input: {
  readonly kind: AttachmentParserKind
  readonly buffer: Buffer
}) => AttachmentParserWorkerPort

const PARSER_MAX_OLD_GENERATION_MB = 128
const PARSER_MAX_YOUNG_GENERATION_MB = 32
const PARSER_STACK_MB = 4

/**
 * Starts the parser worker entry at `entryPath` (attachment-parser-worker-entry.ts, as the main
 * build emits it) for one job. The OCR worker entry is emitted beside it.
 */
export function attachmentParserWorkerFactory(entryPath: string) {
  const create: ParserWorkerFactory = (input) =>
    new Worker(entryPath, {
      workerData: {
        ...input,
        maxExtractedTextChars: ATTACHMENT.MAX_EXTRACTED_TEXT_CHARS,
        maxImagePixels: ATTACHMENT.MAX_IMAGE_PIXELS,
        maxOcrImagePixels: ATTACHMENT.MAX_OCR_IMAGE_PIXELS,
        ocrCachePath: path.join(os.homedir(), '.openwaggle', 'cache', 'tesseract'),
        ocrWorkerPath: path.join(path.dirname(entryPath), OCR_TESSERACT_WORKER_FILE_NAME),
      } satisfies AttachmentParseJob,
      resourceLimits: {
        maxOldGenerationSizeMb: PARSER_MAX_OLD_GENERATION_MB,
        maxYoungGenerationSizeMb: PARSER_MAX_YOUNG_GENERATION_MB,
        stackSizeMb: PARSER_STACK_MB,
      },
    })
  return create
}

/** The main bundle is one file, so `__dirname` is where the main build emits the worker entries. */
const createParserWorker = attachmentParserWorkerFactory(
  path.join(__dirname, ATTACHMENT_PARSER_WORKER_FILE_NAME),
)

function parserWorkerMessage(value: unknown) {
  if (typeof value !== 'object' || value === null || !('ok' in value)) return undefined
  if (value.ok === true && 'text' in value && typeof value.text === 'string') {
    return { ok: true, text: value.text } satisfies ParserWorkerMessage
  }
  if (value.ok === false && 'error' in value && typeof value.error === 'string') {
    return { ok: false, error: value.error } satisfies ParserWorkerMessage
  }
  return undefined
}

export function runAttachmentParserWorker(
  input: { readonly kind: AttachmentParserKind; readonly buffer: Buffer },
  signal: AbortSignal,
  workerFactory: ParserWorkerFactory = createParserWorker,
) {
  return new Promise<string>((resolve, reject) => {
    const worker = workerFactory(input)
    let settled = false
    let aborting = false
    const cleanup = () => {
      signal.removeEventListener('abort', onAbort)
      worker.off('message', onMessage)
      worker.off('error', onError)
      worker.off('exit', onExit)
    }
    const finish = (complete: () => void) => {
      if (settled) return
      settled = true
      cleanup()
      complete()
    }
    const onMessage = (value: unknown) => {
      const message = parserWorkerMessage(value)
      if (!message) {
        finish(() => reject(new Error('Attachment parser worker returned an invalid response.')))
        return
      }
      finish(() =>
        message.ok
          ? resolve(message.text ?? '')
          : reject(new Error(message.error ?? 'Attachment parser failed.')),
      )
    }
    const onError = (error: Error) => finish(() => reject(error))
    const onExit = (code: number) => {
      if (aborting) return
      finish(() =>
        reject(
          code === 0
            ? new Error('Attachment parser worker exited without a response.')
            : new Error(`Attachment parser worker exited with code ${String(code)}.`),
        ),
      )
    }
    const onAbort = () => {
      if (aborting) return
      aborting = true
      void worker.terminate().then(
        () => finish(() => reject(attachmentExtractionTimeoutError())),
        (error: unknown) =>
          finish(() => reject(error instanceof Error ? error : new Error(String(error)))),
      )
    }
    worker.once('message', onMessage)
    worker.once('error', onError)
    worker.once('exit', onExit)
    signal.addEventListener('abort', onAbort, { once: true })
    if (signal.aborted) onAbort()
  })
}
