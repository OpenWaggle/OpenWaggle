import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { OCR_ENGINE_MODE, OCR_FULL_CORE_ERROR } from '../../src/main/utils/ocr-tesseract-worker'
import { isPrunedRuntimeEntry } from '../electron-builder-runtime-trim'
import { assertOcrWorkerEntryStarts } from '../native-ocr-probe'
import { buildMainWorkerEntry, OCR_TESSERACT_WORKER_ENTRY } from '../vite/main-worker-entries'

/**
 * #497: tesseract.js 7.0.0's own Node worker loads the full cores whatever it is asked, so OCR failed
 * in every packaged app, which ships only the LSTM-only cores, while dev, which prunes nothing,
 * worked. The attachment parser now starts tesseract.js with its own worker entry
 * (src/main/adapters/process-entries/ocr-tesseract-worker-entry.ts). This builds that entry as the app build emits it
 * and runs it through the real `createWorker` on Electron's V8, with every file packaging prunes
 * unloadable and unreadable, as it is in `app.asar`.
 */
const requireFromHere = createRequire(import.meta.url)
const electronBinary = String(requireFromHere('electron'))
const tesseractEntry = requireFromHere.resolve('tesseract.js')
const tesseractRoot = path.dirname(requireFromHere.resolve('tesseract.js/package.json'))
const coreRoot = path.dirname(
  createRequire(tesseractEntry).resolve('tesseract.js-core/package.json'),
)

const FIXTURES = path.resolve(
  import.meta.dirname,
  '../../tests/fixtures/ocr-worker/packaged-ocr-core',
)
const PRUNE_HOOK = path.join(FIXTURES, 'prune-hook.ts')
const RUNNER = path.join(FIXTURES, 'runner.ts')

let scratch = ''
let workerEntry = ''

beforeAll(async () => {
  // Built inside the checkout, as the app build emits it beside the main bundle, so it resolves
  // tesseract.js from the checkout's node_modules.
  await mkdir(path.resolve('.tmp'), { recursive: true })
  scratch = await mkdtemp(path.resolve('.tmp', 'packaged-ocr-core-'))
  await buildMainWorkerEntry(OCR_TESSERACT_WORKER_ENTRY, scratch)
  workerEntry = path.join(scratch, OCR_TESSERACT_WORKER_ENTRY.fileName)
}, 60_000)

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
    OCR_TEST_WORKER_ENTRY: workerEntry,
    OCR_TEST_EMPTY: scratch,
    OCR_TEST_OEM: String(engineMode),
    OCR_TEST_NO_RELAXED_SIMD: noRelaxedSimd ? '1' : '0',
  }
  const stdout = await new Promise<string>((resolve, reject) => {
    execFile(
      electronBinary,
      ['--require', PRUNE_HOOK, RUNNER],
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

  it("starts in the packaged-app probe's check", async () => {
    await expect(assertOcrWorkerEntryStarts(workerEntry)).resolves.toBeUndefined()
  })

  it('refuses an engine mode that needs a full core, before it loads one', async () => {
    const legacyTesseractOnly = 0
    const result = await loadPackagedCore(false, legacyTesseractOnly)

    expect(result.error).toContain(OCR_FULL_CORE_ERROR)
    expect(result.requested).toEqual([])
  })
})
