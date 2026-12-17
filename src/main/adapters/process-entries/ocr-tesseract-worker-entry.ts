/**
 * The attachment parser's tesseract.js worker (#497, ocr-tesseract-worker.ts). It does what
 * tesseract.js 7.0.0's `src/worker-script/node/index.js` does, with a core loader that loads the
 * LSTM-only cores. The main build emits it beside the main bundle as
 * `OCR_TESSERACT_WORKER_FILE_NAME` (scripts/vite/main-worker-entries.ts), and the parser passes
 * that file to `createWorker`'s `workerPath`.
 */
import { createRequire } from 'node:module'
import { parentPort } from 'node:worker_threads'
import {
  OCR_CORE_MODULES,
  OCR_FULL_CORE_ERROR,
  OCR_WORKER_MODULES,
} from '../../utils/ocr-tesseract-worker'

const CORE_STATUS = 'loading tesseract core'

/** The job reply tesseract.js's worker script hands its adapter's `getCore` (`res`). */
interface CoreLoadReply {
  readonly progress: (update: { readonly status: string; readonly progress: number }) => void
}

/** tesseract.js's worker script (`src/worker-script/index.js`): its job dispatcher and adapter. */
type DispatchHandlers = (packet: unknown, send: (message: unknown) => void) => void
type SetAdapter = (adapter: object) => void
/** wasm-feature-detect's relaxed-SIMD check. */
type RelaxedSimdCheck = () => Promise<boolean>
/** tesseract.js's Node cache adapter functions (`src/worker-script/node/cache.js`). */
type CacheFunction = (...args: readonly unknown[]) => Promise<unknown>
/** tesseract.js's Node gunzip (`src/worker-script/node/gunzip.js`, zlib's `gunzipSync`). */
type Gunzip = (data: Uint8Array) => Uint8Array

interface TesseractWorkerScript {
  readonly dispatchHandlers: DispatchHandlers
  readonly setAdapter: SetAdapter
}

interface FeatureDetect {
  readonly relaxedSimd: RelaxedSimdCheck
}

interface TesseractCache {
  readonly readCache: CacheFunction
  readonly writeCache: CacheFunction
  readonly deleteCache: CacheFunction
  readonly checkCache: CacheFunction
}

// tesseract.js's modules are untyped JavaScript. These guards check only that each export the
// worker calls is a function. Its signature is not checked: the types above are tesseract.js 7.0.0's,
// and ocr-tesseract-worker.unit.test.ts fails when either package leaves the release they were read
// from (OCR_CHECKED_TESSERACT_RELEASES). The checks are plain so the worker bundles no library.
function hasFunctions(value: unknown, keys: readonly string[]) {
  return (
    typeof value === 'object' &&
    value !== null &&
    keys.every((key) => typeof Reflect.get(value, key) === 'function')
  )
}

function isTesseractWorkerScript(value: unknown): value is TesseractWorkerScript {
  return hasFunctions(value, ['dispatchHandlers', 'setAdapter'])
}

function isFeatureDetect(value: unknown): value is FeatureDetect {
  return hasFunctions(value, ['relaxedSimd'])
}

function isTesseractCache(value: unknown): value is TesseractCache {
  return hasFunctions(value, ['readCache', 'writeCache', 'deleteCache', 'checkCache'])
}

function isGunzip(value: unknown): value is Gunzip {
  return typeof value === 'function'
}

/** Loads one of tesseract.js's modules and checks it has the shape the worker calls. */
function loadChecked<T>(
  tesseractRequire: NodeJS.Require,
  moduleName: string,
  isExpected: (value: unknown) => value is T,
) {
  const loaded: unknown = tesseractRequire(moduleName)
  if (!isExpected(loaded)) {
    throw new Error(`tesseract.js's ${moduleName} is not what the OCR worker calls.`)
  }
  return loaded
}

function loadTesseractModules() {
  // tesseract.js-core and wasm-feature-detect are tesseract.js's dependencies, so they resolve from
  // tesseract.js, as its own worker resolves them.
  const tesseractRequire = createRequire(createRequire(__filename).resolve('tesseract.js'))
  return {
    tesseractRequire,
    workerScript: loadChecked(tesseractRequire, OCR_WORKER_MODULES.worker, isTesseractWorkerScript),
    relaxedSimd: loadChecked(tesseractRequire, OCR_WORKER_MODULES.featureDetect, isFeatureDetect)
      .relaxedSimd,
    cache: loadChecked(tesseractRequire, OCR_WORKER_MODULES.cache, isTesseractCache),
    gunzip: loadChecked(tesseractRequire, OCR_WORKER_MODULES.gunzip, isGunzip),
  }
}

/** The adapter's `getCore`: loads the LSTM-only core this CPU runs, once. */
function lstmOnlyCoreLoader(tesseractRequire: NodeJS.Require, relaxedSimd: RelaxedSimdCheck) {
  let core: unknown
  return async (lstmOnly: unknown, _corePath: unknown, reply: CoreLoadReply) => {
    // createWorker asks for the LSTM-only core for OCR_ENGINE_MODE; any other mode needs a full one.
    if (lstmOnly !== true) throw new Error(OCR_FULL_CORE_ERROR)
    if (core === undefined) {
      reply.progress({ status: CORE_STATUS, progress: 0 })
      const coreModule = (await relaxedSimd())
        ? OCR_CORE_MODULES.relaxedSimd
        : OCR_CORE_MODULES.plain
      core = tesseractRequire(coreModule)
      reply.progress({ status: CORE_STATUS, progress: 1 })
    }
    return core
  }
}

function startOcrTesseractWorker() {
  const port = parentPort
  if (port === null) throw new Error('The OCR worker entry runs only as a worker thread.')
  const tesseract = loadTesseractModules()
  port.on('message', (packet: unknown) => {
    tesseract.workerScript.dispatchHandlers(packet, (message) => port.postMessage(message))
  })
  tesseract.workerScript.setAdapter({
    getCore: lstmOnlyCoreLoader(tesseract.tesseractRequire, tesseract.relaxedSimd),
    gunzip: tesseract.gunzip,
    fetch: globalThis.fetch,
    ...tesseract.cache,
  })
}

startOcrTesseractWorker()
