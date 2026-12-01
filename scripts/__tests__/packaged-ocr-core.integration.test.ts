import { execFile } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { OCR_ENGINE_MODE, OCR_WORKER_OPTIONS } from '../../src/main/utils/ocr-worker-options'
import { isPrunedRuntimeEntry } from '../electron-builder-runtime-trim'

/**
 * #497: packaging kept the `*-lstm` tesseract.js-core builds, but tesseract.js 7.0.0's Node loader
 * never picks them, so OCR failed in every packaged app ("Cannot find module
 * 'tesseract.js-core/tesseract-core-relaxedsimd'") while dev, which prunes nothing, worked. This
 * runs the real loader on Electron's V8, with the attachment parser's options, and makes every
 * file packaging prunes unloadable, as it is in `app.asar`.
 */
const requireFromHere = createRequire(import.meta.url)
const electronBinary = String(requireFromHere('electron'))
const tesseractEntry = requireFromHere.resolve('tesseract.js')
const tesseractRoot = path.dirname(requireFromHere.resolve('tesseract.js/package.json'))
const coreRoot = path.dirname(
  createRequire(tesseractEntry).resolve('tesseract.js-core/package.json'),
)

const WORKER_WRAPPER = String.raw`
const fs = require('node:fs')
const Module = require('node:module')
const path = require('node:path')
const pruned = new Set(JSON.parse(process.env.OCR_TEST_PRUNED))
const resolveFilename = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  const resolved = resolveFilename.call(this, request, ...rest)
  if (path.dirname(resolved) !== process.env.OCR_TEST_CORE_ROOT) return resolved
  // Records each core file the loader asks for, so the test can show this hook saw it.
  fs.appendFileSync(process.env.OCR_TEST_REQUESTED_LOG, path.basename(resolved) + '\n')
  if (pruned.has(path.basename(resolved))) {
    const error = new Error("Cannot find module '" + request + "'")
    error.code = 'MODULE_NOT_FOUND'
    throw error
  }
  return resolved
}
if (process.env.OCR_TEST_NO_WASM_SIMD === '1') {
  const id = require.resolve('wasm-feature-detect', { paths: [process.env.OCR_TEST_TESSERACT_ROOT] })
  const stub = new Module(id)
  stub.exports = { simd: async () => false, relaxedSimd: async () => false }
  stub.loaded = true
  require.cache[id] = stub
}
require(path.join(process.env.OCR_TEST_TESSERACT_ROOT, 'src/worker-script/node/index.js'))
`

const RUNNER = String.raw`
const { createWorker } = require(process.env.OCR_TEST_TESSERACT_ENTRY)
function finish(result) {
  process.stdout.write(JSON.stringify(result))
  process.exit(0)
}
createWorker('eng', Number(process.env.OCR_TEST_OEM), {
  ...JSON.parse(process.env.OCR_TEST_OPTIONS),
  workerPath: process.env.OCR_TEST_WRAPPER,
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
  await writeFile(path.join(scratch, 'worker-wrapper.cjs'), WORKER_WRAPPER)
  await writeFile(path.join(scratch, 'runner.cjs'), RUNNER)
})

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true })
})

async function prunedCoreFiles() {
  const files = await readdir(coreRoot)
  return files.filter((file) => isPrunedRuntimeEntry(`/node_modules/tesseract.js-core/${file}`))
}

async function loadPackagedCore(noWasmSimd: boolean) {
  const pruned = await prunedCoreFiles()
  const requestedLog = path.join(scratch, `requested-${noWasmSimd ? 'no-simd' : 'simd'}.log`)
  await writeFile(requestedLog, '')
  const environment = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    OCR_TEST_PRUNED: JSON.stringify(pruned),
    OCR_TEST_REQUESTED_LOG: requestedLog,
    OCR_TEST_CORE_ROOT: coreRoot,
    OCR_TEST_TESSERACT_ROOT: tesseractRoot,
    OCR_TEST_TESSERACT_ENTRY: tesseractEntry,
    OCR_TEST_WRAPPER: path.join(scratch, 'worker-wrapper.cjs'),
    OCR_TEST_EMPTY: scratch,
    OCR_TEST_OEM: String(OCR_ENGINE_MODE),
    OCR_TEST_OPTIONS: JSON.stringify(OCR_WORKER_OPTIONS),
    OCR_TEST_NO_WASM_SIMD: noWasmSimd ? '1' : '0',
  }
  const stdout = await new Promise<string>((resolve, reject) => {
    execFile(
      electronBinary,
      [path.join(scratch, 'runner.cjs')],
      { env: environment, timeout: 60_000 },
      (error, output) => (error ? reject(error) : resolve(output)),
    )
  })
  const result: { readonly coreLoaded: boolean; readonly error: string | null } = JSON.parse(stdout)
  const requested = (await readFile(requestedLog, 'utf8')).split('\n').filter(Boolean)
  return { ...result, pruned, requested }
}

describe('the packaged tesseract.js-core build', () => {
  it('loads on Electron with WASM SIMD, as the attachment parser starts it', async () => {
    const result = await loadPackagedCore(false)

    expect(result.error ?? '').not.toMatch(/Cannot find module/u)
    expect(result.coreLoaded).toBe(true)
    // The hook saw the loader's request, and the pruned set is the one packaging removes.
    expect(result.requested).toEqual(['tesseract-core-relaxedsimd.js'])
    expect(result.pruned).toContain('tesseract-core-relaxedsimd-lstm.js')
  })

  it('loads on a CPU without WASM SIMD', async () => {
    const result = await loadPackagedCore(true)

    expect(result.error ?? '').not.toMatch(/Cannot find module/u)
    expect(result.coreLoaded).toBe(true)
    expect(result.requested).toEqual(['tesseract-core.js'])
    expect(result.pruned).toContain('tesseract-core-lstm.js')
  })
})
