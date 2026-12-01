import { createRequire } from 'node:module'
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

describe('starting the OCR worker entry in the packaged-app probe', () => {
  it('starts the entry and its core, as the packaged app runs them', async () => {
    const tesseractEntry = createRequire(import.meta.url).resolve('tesseract.js')

    await expect(
      assertOcrWorkerEntryStarts(resolvingTesseractTo(tesseractEntry)),
    ).resolves.toBeUndefined()
  })

  it.each([
    [{ missingCore: 'tesseract-core-relaxedsimd-lstm.js' }, /Cannot find module/u],
    [{ notACore: 'tesseract-core-relaxedsimd-lstm.js' }, /not a core/u],
    // tesseract.js does not catch a core that fails to start (a missing or corrupt .wasm).
    [{ failingCore: 'tesseract-core-relaxedsimd-lstm.js' }, /failed to start|exited/u],
    // A module the entry requires at startup.
    [
      { missingFile: 'tesseract.js/src/worker-script/node/gunzip.js' },
      /Cannot find module|exited/u,
    ],
  ])('fails when the entry cannot start its core (%o)', async (fixture, error) => {
    const resolveModule = resolvingTesseractTo(tesseractFixture(fixture))

    await expect(assertOcrWorkerEntryStarts(resolveModule)).rejects.toThrow(error)
  })

  it('gives up on an entry that never answers', async () => {
    const resolveModule = resolvingTesseractTo(tesseractFixture({ silentWorker: true }))
    const timeoutMs = 200

    await expect(assertOcrWorkerEntryStarts(resolveModule, timeoutMs)).rejects.toThrow(
      `did not start its core within ${timeoutMs} ms`,
    )
  })

  it.each([
    ['electron', 1],
    ['node', 0],
  ] as const)('runs it after the native modules in %s mode %i times', async (mode, starts) => {
    const order: string[] = []
    const assertModules = vi.fn(async () => {
      order.push('modules')
    })
    const startOcrWorkerEntry = vi.fn(async () => {
      order.push('ocr')
    })

    await runNativeLoadProbe(mode, assertModules, startOcrWorkerEntry)

    expect(assertModules).toHaveBeenCalledWith(mode)
    expect(startOcrWorkerEntry).toHaveBeenCalledTimes(starts)
    expect(order).toEqual(starts === 1 ? ['modules', 'ocr'] : ['modules'])
  })
})
