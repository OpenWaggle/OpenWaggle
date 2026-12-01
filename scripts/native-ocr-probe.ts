import { createRequire } from 'node:module'
import { Worker } from 'node:worker_threads'
import { Schema } from '@shared/schema'
import path from 'node:path'
import {
  OCR_CORE_MODULES,
  OCR_TESSERACT_WORKER_FILE_NAME,
  OCR_WORKER_MODULES,
} from '../src/main/utils/ocr-tesseract-worker'
import { objectFields, unknownField } from './support/object-fields'

/** Resolves a module from the app's module root, as the app does (native-load-probe.ts). */
type ModuleResolver = (moduleName: string) => string

/**
 * How long the OCR worker entry gets to start its core: about 0.2 s on a recent Mac. A core that
 * fails to start can leave the job without an answer (tesseract.js does not catch a failed core
 * start), and the packaged smoke runs unattended.
 */
export const OCR_WORKER_START_TIMEOUT_MS = 15_000

/** The OCR worker entry inside a packaged app's `app.asar`, where the main build emits it. */
export function packagedOcrWorkerEntry(asarPath: string) {
  return path.join(asarPath, 'out', 'main', OCR_TESSERACT_WORKER_FILE_NAME)
}

/**
 * The attachment parser's tesseract.js worker entry (src/main/utils/ocr-tesseract-worker.ts):
 * every module it loads, resolved from tesseract.js's main module as the entry resolves them,
 * including both cores, so the check covers CPUs with and without relaxed SIMD.
 */
export function assertTesseractWorkerLoads(resolveModule: ModuleResolver) {
  const tesseractRequire = createRequire(resolveModule('tesseract.js'))
  for (const moduleName of Object.values(OCR_WORKER_MODULES)) void tesseractRequire(moduleName)
  for (const core of Object.values(OCR_CORE_MODULES)) {
    if (typeof tesseractRequire(core) !== 'function') {
      throw new Error(`${core} is not a Tesseract core.`)
    }
  }
}

const ocrWorkerReplySchema = Schema.Struct({
  action: unknownField,
  status: unknownField,
  data: unknownField,
})

/**
 * Starts the OCR worker entry file (src/main/utils/ocr-tesseract-worker-entry.ts, as the main build
 * emits it) and sends it the first job `createWorker` sends: load and start the Tesseract core. It
 * resolves once the core's WASM runs, before any language data loads, so the packaged app's own
 * entry, modules and core files are checked on every platform. It rejects on a `reject` reply, a
 * worker error or exit, or the deadline.
 */
export async function assertOcrWorkerEntryStarts(
  entryPath: string,
  timeoutMs: number = OCR_WORKER_START_TIMEOUT_MS,
) {
  // A Worker takes only an absolute path, or a relative one starting with `./`.
  const worker = new Worker(path.resolve(entryPath))
  let deadline: ReturnType<typeof setTimeout> | undefined
  try {
    await new Promise<void>((resolve, reject) => {
      deadline = setTimeout(() => {
        reject(new Error(`OCR worker entry did not start its core within ${timeoutMs} ms.`))
      }, timeoutMs)
      worker.once('error', reject)
      worker.once('exit', (code) => {
        reject(new Error(`OCR worker entry exited with code ${code} before starting its core.`))
      })
      worker.on('message', (message: unknown) => {
        const reply = objectFields(ocrWorkerReplySchema, message)
        if (reply?.action !== 'load') return
        if (reply.status === 'resolve') resolve()
        if (reply.status === 'reject') reject(new Error(`OCR worker entry: ${String(reply.data)}`))
      })
      // `lstmOnly`: what createWorker sends for OCR_ENGINE_MODE, the only mode the entry serves.
      worker.postMessage({
        workerId: 'native-load-probe',
        jobId: 'load',
        action: 'load',
        payload: { options: { lstmOnly: true, logging: false } },
      })
    })
  } finally {
    clearTimeout(deadline)
    await worker.terminate()
  }
}
