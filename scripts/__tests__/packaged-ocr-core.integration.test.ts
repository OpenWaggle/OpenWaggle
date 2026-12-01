import { execFile } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  OCR_ENGINE_MODE,
  OCR_FULL_CORE_ERROR,
  ocrTesseractWorkerUrl,
} from '../../src/main/utils/ocr-tesseract-worker'
import { isPrunedRuntimeEntry } from '../electron-builder-runtime-trim'

/**
 * #497: tesseract.js 7.0.0's own Node worker loads the full cores whatever it is asked, so OCR failed
 * in every packaged app, which ships only the LSTM-only cores, while dev, which prunes nothing,
 * worked. The attachment parser now starts tesseract.js with its own worker entry
 * (src/main/utils/ocr-tesseract-worker.ts). This runs that entry through the real `createWorker` on
 * Electron's V8, with every file packaging prunes unloadable and unreadable, as it is in `app.asar`.
 */
const requireFromHere = createRequire(import.meta.url)
const electronBinary = String(requireFromHere('electron'))
const tesseractEntry = requireFromHere.resolve('tesseract.js')
const tesseractRoot = path.dirname(requireFromHere.resolve('tesseract.js/package.json'))
const coreRoot = path.dirname(
  createRequire(tesseractEntry).resolve('tesseract.js-core/package.json'),
)

// Preloaded with `--require`, which Node also runs in every worker thread.
const PRUNE_HOOK = String.raw`
const fs = require('node:fs')
const Module = require('node:module')
const path = require('node:path')
const pruned = new Set(JSON.parse(process.env.OCR_TEST_PRUNED))
const resolveFilename = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  const resolved = resolveFilename.call(this, request, ...rest)
  if (path.dirname(resolved) !== process.env.OCR_TEST_CORE_ROOT) return resolved
  // Records each core file the worker asks for, so the test can show this hook saw it.
  fs.appendFileSync(process.env.OCR_TEST_REQUESTED_LOG, path.basename(resolved) + '\n')
  if (pruned.has(path.basename(resolved))) {
    const error = new Error("Cannot find module '" + request + "'")
    error.code = 'MODULE_NOT_FOUND'
    throw error
  }
  return resolved
}
// The cores read their .wasm beside them through fs, so pruned ones must be unreadable too.
const isPrunedFile = (file) =>
  typeof file === 'string' &&
  path.dirname(file) === process.env.OCR_TEST_CORE_ROOT &&
  pruned.has(path.basename(file))
const missingFile = (file) =>
  Object.assign(new Error("ENOENT: no such file or directory, open '" + file + "'"), { code: 'ENOENT' })
const { readFileSync, readFile } = fs
fs.readFileSync = function (file, ...rest) {
  if (isPrunedFile(file)) throw missingFile(file)
  return readFileSync.call(this, file, ...rest)
}
fs.readFile = function (file, ...rest) {
  if (!isPrunedFile(file)) return readFile.call(this, file, ...rest)
  const callback = rest.at(-1)
  process.nextTick(() => callback(missingFile(file)))
}
const readFilePromise = fs.promises.readFile
fs.promises.readFile = function (file, ...rest) {
  if (isPrunedFile(file)) return Promise.reject(missingFile(file))
  return readFilePromise.call(this, file, ...rest)
}
if (process.env.OCR_TEST_NO_RELAXED_SIMD === '1') {
  const id = require.resolve('wasm-feature-detect', { paths: [process.env.OCR_TEST_TESSERACT_ROOT] })
  const stub = new Module(id)
  stub.exports = { ...require(id), relaxedSimd: async () => false }
  stub.loaded = true
  require.cache[id] = stub
}
`

const RUNNER = String.raw`
const { createWorker } = require(process.env.OCR_TEST_TESSERACT_ENTRY)
function finish(result) {
  process.stdout.write(JSON.stringify(result))
  process.exit(0)
}
createWorker('eng', Number(process.env.OCR_TEST_OEM), {
  workerPath: new URL(process.env.OCR_TEST_WORKER_URL),
  // The run ends once the core's WASM has compiled and started, before any language data is
  // read or downloaded.
  langPath: process.env.OCR_TEST_EMPTY,
  cachePath: process.env.OCR_TEST_EMPTY,
  logger: (message) => {
    if (message.status === 'initializing tesseract' && message.progress === 1) {
      finish({ coreLoaded: true, error: null })
    }
  },
  errorHandler: (error) => finish({ coreLoaded: false, error: String(error) }),
}).catch((error) => finish({ coreLoaded: false, error: String(error) }))
`

let scratch = ''

beforeAll(async () => {
  scratch = await mkdtemp(path.join(os.tmpdir(), 'packaged-ocr-core-'))
  await writeFile(path.join(scratch, 'prune-hook.cjs'), PRUNE_HOOK)
  await writeFile(path.join(scratch, 'runner.cjs'), RUNNER)
})

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true })
})

async function prunedCoreFiles() {
  const files = await readdir(coreRoot)
  return files.filter((file) => isPrunedRuntimeEntry(`/node_modules/tesseract.js-core/${file}`))
}

async function loadPackagedCore(noRelaxedSimd: boolean, engineMode: number = OCR_ENGINE_MODE) {
  const pruned = await prunedCoreFiles()
  const requestedLog = path.join(
    scratch,
    `requested-${noRelaxedSimd ? 'plain' : 'relaxed-simd'}-${engineMode}.log`,
  )
  await writeFile(requestedLog, '')
  const environment = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    OCR_TEST_PRUNED: JSON.stringify(pruned),
    OCR_TEST_REQUESTED_LOG: requestedLog,
    OCR_TEST_CORE_ROOT: coreRoot,
    OCR_TEST_TESSERACT_ROOT: tesseractRoot,
    OCR_TEST_TESSERACT_ENTRY: tesseractEntry,
    OCR_TEST_WORKER_URL: ocrTesseractWorkerUrl(pathToFileURL(tesseractEntry).href),
    OCR_TEST_EMPTY: scratch,
    OCR_TEST_OEM: String(engineMode),
    OCR_TEST_NO_RELAXED_SIMD: noRelaxedSimd ? '1' : '0',
  }
  const stdout = await new Promise<string>((resolve, reject) => {
    execFile(
      electronBinary,
      ['--require', path.join(scratch, 'prune-hook.cjs'), path.join(scratch, 'runner.cjs')],
      { env: environment, timeout: 45_000 },
      (error, output) => (error ? reject(error) : resolve(output)),
    )
  })
  const result: { readonly coreLoaded: boolean; readonly error: string | null } = JSON.parse(stdout)
  const requested = (await readFile(requestedLog, 'utf8')).split('\n').filter(Boolean)
  return { ...result, pruned, requested }
}

describe('the packaged tesseract.js-core build', () => {
  it('loads on Electron with relaxed WASM SIMD, as the attachment parser starts it', async () => {
    const result = await loadPackagedCore(false)

    expect(result.error ?? '').not.toMatch(/Cannot find module/u)
    expect(result.coreLoaded).toBe(true)
    // The hook saw the worker's request, and the pruned set is the one packaging removes.
    expect(result.requested).toEqual(['tesseract-core-relaxedsimd-lstm.js'])
    expect(result.pruned).toContain('tesseract-core-relaxedsimd.js')
  })

  it('loads on a CPU without relaxed WASM SIMD', async () => {
    const result = await loadPackagedCore(true)

    expect(result.error ?? '').not.toMatch(/Cannot find module/u)
    expect(result.coreLoaded).toBe(true)
    expect(result.requested).toEqual(['tesseract-core-lstm.js'])
    expect(result.pruned).toContain('tesseract-core.js')
  })

  it('refuses an engine mode that needs a full core, before it loads one', async () => {
    const legacyTesseractOnly = 0
    const result = await loadPackagedCore(false, legacyTesseractOnly)

    expect(result.error).toContain(OCR_FULL_CORE_ERROR)
    expect(result.requested).toEqual([])
  })
})
