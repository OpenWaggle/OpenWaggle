/**
 * How the attachment parser runs tesseract.js.
 *
 * tesseract.js 7.0.0's Node worker entry cannot load the LSTM-only cores it ships: its core loader
 * (`src/worker-script/node/getCore.js`) compares the boolean `lstmOnly` it receives with the `OEM`
 * numbers, so it always loads the full core (#497). The parser therefore starts tesseract.js with
 * its own worker entry, through the public `workerPath` option. The entry is tesseract.js's Node
 * one with a core loader that loads `OCR_CORE_MODULES`, which are about 1.2 MB smaller than the full
 * cores and read the same text. Packaging ships only those cores
 * (scripts/packaged-runtime-packages.ts). `scripts/native-ocr-probe.ts` loads them and starts
 * this entry in the packaged app, and `scripts/__tests__/packaged-ocr-core.integration.test.ts` runs this entry
 * against the packaged file set.
 */

/**
 * The tesseract.js and tesseract.js-core releases this entry was checked against: it copies
 * tesseract.js's `src/worker-script/node/index.js`, relies on how `createWorker` computes
 * `lstmOnly` and how `src/worker-script/index.js` calls the adapter, and names the core files.
 * Moving either package fails `ocr-tesseract-worker.unit.test.ts` until the entry is checked
 * against the new release, or dropped if its own loader loads the LSTM-only cores (DEPENDENCIES.md).
 */
export const OCR_CHECKED_TESSERACT_RELEASES = {
  'tesseract.js': '7.0.0',
  'tesseract.js-core': '7.0.0',
} as const

/** `OEM.LSTM_ONLY`: recognize with the LSTM engine and load its LSTM-only language data. */
export const OCR_ENGINE_MODE = 1

/**
 * The tesseract.js-core builds the worker entry loads: relaxed SIMD where the CPU has it, the plain
 * build otherwise. It skips the SIMD-only build, so a CPU with SIMD but without relaxed SIMD runs
 * the plain one instead of a build packaging drops.
 */
export const OCR_CORE_MODULES = {
  relaxedSimd: 'tesseract.js-core/tesseract-core-relaxedsimd-lstm',
  plain: 'tesseract.js-core/tesseract-core-lstm',
} as const

/** Why the worker entry refuses an engine mode that needs a full core, which packaging drops. */
export const OCR_FULL_CORE_ERROR =
  'The OCR worker entry loads only the LSTM-only Tesseract cores; start tesseract.js with OEM.LSTM_ONLY.'

/** The tesseract.js modules the worker entry loads, relative to tesseract.js's main module. */
export const OCR_WORKER_MODULES = {
  worker: './worker-script',
  gunzip: './worker-script/node/gunzip',
  cache: './worker-script/node/cache',
  featureDetect: 'wasm-feature-detect',
} as const

/**
 * The worker entry, as a `data:` URL for `createWorker`'s `workerPath` (`new URL(...)`): an ES
 * module that resolves tesseract.js's worker modules, tesseract.js-core and wasm-feature-detect
 * from `tesseractEntryUrl`, the file URL of tesseract.js's main module.
 */
export function ocrTesseractWorkerUrl(tesseractEntryUrl: string) {
  const source = `
import { createRequire } from 'node:module'
import { parentPort } from 'node:worker_threads'

const require = createRequire(${JSON.stringify(tesseractEntryUrl)})
const worker = require(${JSON.stringify(OCR_WORKER_MODULES.worker)})
const gunzip = require(${JSON.stringify(OCR_WORKER_MODULES.gunzip)})
const cache = require(${JSON.stringify(OCR_WORKER_MODULES.cache)})
const { relaxedSimd } = require(${JSON.stringify(OCR_WORKER_MODULES.featureDetect)})

let core
async function getCore(lstmOnly, _corePath, res) {
  // createWorker asks for the LSTM-only core for OCR_ENGINE_MODE; any other mode needs a full one.
  if (lstmOnly !== true) throw new Error(${JSON.stringify(OCR_FULL_CORE_ERROR)})
  if (core === undefined) {
    res.progress({ status: 'loading tesseract core', progress: 0 })
    core = require((await relaxedSimd())
      ? ${JSON.stringify(OCR_CORE_MODULES.relaxedSimd)}
      : ${JSON.stringify(OCR_CORE_MODULES.plain)})
    res.progress({ status: 'loading tesseract core', progress: 1 })
  }
  return core
}

parentPort.on('message', (packet) => {
  worker.dispatchHandlers(packet, (message) => parentPort.postMessage(message))
})
worker.setAdapter({ getCore, gunzip, fetch: globalThis.fetch, ...cache })
`
  return `data:text/javascript,${encodeURIComponent(source)}`
}
