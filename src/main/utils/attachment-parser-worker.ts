import { ATTACHMENT } from '@shared/constants/resource-limits'
import { homeDirectory } from '../adapters/platform/platform-info'
import { processEntryPaths } from '../adapters/process-entries/process-entry-paths'
import { startWorkerThread } from '../adapters/process-entries/worker-thread-launcher'
import { platformPath } from '../platform/platform-services'
import { attachmentExtractionTimeoutError } from './attachment-extraction-scheduler'
import {
  attachmentParseReply,
  type AttachmentParseJob,
  type AttachmentParserKind,
} from './attachment-parser-job'
import { OCR_TESSERACT_WORKER_FILE_NAME } from './ocr-tesseract-worker'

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
  const create: ParserWorkerFactory = (input) => {
    const path = platformPath()
    return startWorkerThread(entryPath, {
      workerData: {
        ...input,
        maxExtractedTextChars: ATTACHMENT.MAX_EXTRACTED_TEXT_CHARS,
        maxImagePixels: ATTACHMENT.MAX_IMAGE_PIXELS,
        maxOcrImagePixels: ATTACHMENT.MAX_OCR_IMAGE_PIXELS,
        ocrCachePath: path.join(homeDirectory(), '.openwaggle', 'cache', 'tesseract'),
        ocrWorkerPath: path.join(path.dirname(entryPath), OCR_TESSERACT_WORKER_FILE_NAME),
      } satisfies AttachmentParseJob,
      resourceLimits: {
        maxOldGenerationSizeMb: PARSER_MAX_OLD_GENERATION_MB,
        maxYoungGenerationSizeMb: PARSER_MAX_YOUNG_GENERATION_MB,
        stackSizeMb: PARSER_STACK_MB,
      },
    })
  }
  return create
}

/** The parser entry the main build emits beside the main bundle (process-entries/). */
const createParserWorker = attachmentParserWorkerFactory(processEntryPaths.attachmentParserWorker())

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
      const message = attachmentParseReply(value)
      if (!message) {
        finish(() => reject(new Error('Attachment parser worker returned an invalid response.')))
        return
      }
      finish(() => (message.ok ? resolve(message.text) : reject(new Error(message.error))))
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
