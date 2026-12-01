import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runNativeLoadProbe } from '../native-load-probe'
import { assertOcrWorkerEntryStarts, assertTesseractWorkerLoads } from '../native-ocr-probe'
import {
  removeTesseractFixtures,
  tesseractFixture,
} from '../test-support/tesseract-install-fixture'

afterEach(removeTesseractFixtures)

/** The app's module resolver, with tesseract.js resolving to `tesseractEntry`. */
function resolvingTesseractTo(tesseractEntry: string) {
  return (moduleName: string) => {
    expect(moduleName).toBe('tesseract.js')
    return tesseractEntry
  }
}

// #497: the probe once loaded tesseract.js's own core loader, which picks a core the packaged
// parser does not load, and kept passing while OCR failed in every packaged app. Each fixture has
// every core, full ones included as in dev, minus the one a case removes.
describe("the packaged-app probe's OCR worker check", () => {
  it("loads the OCR worker's modules and both of its cores through tesseract.js", () => {
    expect(() =>
      assertTesseractWorkerLoads(resolvingTesseractTo(tesseractFixture({}))),
    ).not.toThrow()
  })

  it.each([
    ['tesseract-core-relaxedsimd-lstm.js', /tesseract-core-relaxedsimd-lstm/u],
    ['tesseract-core-lstm.js', /tesseract-core-lstm/u],
  ])("fails when the OCR worker's core %s does not load", (missingCore, error) => {
    expect(() =>
      assertTesseractWorkerLoads(resolvingTesseractTo(tesseractFixture({ missingCore }))),
    ).toThrow(error)
  })

  it.each([
    'tesseract.js/src/worker-script/index.js',
    'tesseract.js/src/worker-script/node/gunzip.js',
    'tesseract.js/src/worker-script/node/cache.js',
    'wasm-feature-detect/index.js',
  ])("fails when the OCR worker's module %s does not load", (missingFile) => {
    expect(() =>
      assertTesseractWorkerLoads(resolvingTesseractTo(tesseractFixture({ missingFile }))),
    ).toThrow(/Cannot find module/u)
  })

  it("fails when an OCR worker's core is not a Tesseract core", () => {
    const tesseractEntry = tesseractFixture({ notACore: 'tesseract-core-lstm.js' })

    expect(() => assertTesseractWorkerLoads(resolvingTesseractTo(tesseractEntry))).toThrow(
      'tesseract.js-core/tesseract-core-lstm is not a Tesseract core.',
    )
  })
})

const ENTRIES = path.resolve(import.meta.dirname, '../../tests/fixtures/ocr-worker/entries')

// The real entry, built as the app build emits it, starts in packaged-ocr-core.integration.test.ts.
describe('starting the OCR worker entry in the packaged-app probe', () => {
  it('resolves once the entry has started its core', async () => {
    await expect(
      assertOcrWorkerEntryStarts(path.join(ENTRIES, 'starts.cjs')),
    ).resolves.toBeUndefined()
  })

  it.each([
    ['rejects.cjs', /OCR worker entry: Error: Cannot find module/u],
    // tesseract.js does not catch a core that fails to start (a missing or corrupt .wasm).
    ['core-fails.cjs', 'The core WASM failed to start.'],
    ['missing.cjs', "Cannot find module './worker-script'"],
  ])('fails when the entry %s cannot start its core', async (entry, error) => {
    await expect(assertOcrWorkerEntryStarts(path.join(ENTRIES, entry))).rejects.toThrow(error)
  })

  it('starts an entry given relative to the working directory, as the packaged smoke gives it', async () => {
    const entry = path.relative(process.cwd(), path.join(ENTRIES, 'starts.cjs'))

    await expect(assertOcrWorkerEntryStarts(entry)).resolves.toBeUndefined()
  })

  it('gives up on an entry that never answers', async () => {
    const timeoutMs = 200

    await expect(
      assertOcrWorkerEntryStarts(path.join(ENTRIES, 'silent.cjs'), timeoutMs),
    ).rejects.toThrow(`did not start its core within ${timeoutMs} ms`)
  })

  const workerEntries = {
    mainDirectory: '/app.asar/out/main',
    parserFixtures: '/workspace/tests/fixtures/attachments/parser-probe',
  }

  it.each([
    ['electron', workerEntries, 1],
    ['electron', undefined, 0],
    ['node', workerEntries, 0],
  ] as const)(
    'starts the worker entries after the native modules in %s mode for %o, %i times',
    async (mode, entries, starts) => {
      const order: string[] = []
      const assertModules = vi.fn(async () => {
        order.push('modules')
      })
      const startWorkerEntries = vi.fn(async (_probe: typeof workerEntries) => {
        order.push('workers')
      })

      await runNativeLoadProbe(mode, assertModules, entries, startWorkerEntries)

      expect(assertModules).toHaveBeenCalledWith(mode)
      expect(startWorkerEntries).toHaveBeenCalledTimes(starts)
      if (starts === 1) expect(startWorkerEntries).toHaveBeenCalledWith(entries)
      expect(order).toEqual(starts === 1 ? ['modules', 'workers'] : ['modules'])
    },
  )
})
