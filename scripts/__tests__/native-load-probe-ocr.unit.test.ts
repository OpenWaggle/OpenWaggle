import { createRequire } from 'node:module'
import { afterEach, describe, expect, it } from 'vitest'
import {
  assertOcrWorkerEntryStarts,
  assertTesseractWorkerLoads,
  type NativeModuleLoader,
} from '../native-load-probe'
import {
  removeTesseractFixtures,
  tesseractFixture,
} from '../test-support/tesseract-install-fixture'

afterEach(removeTesseractFixtures)

/** The probe's loader, with tesseract.js resolving to `tesseractEntry`. */
function loaderResolvingTesseractTo(tesseractEntry: string) {
  const load = (moduleName: string) => {
    throw new Error(`Unexpected module ${moduleName}.`)
  }
  return Object.assign(load, {
    resolve: (moduleName: string) => {
      expect(moduleName).toBe('tesseract.js')
      return tesseractEntry
    },
  }) satisfies NativeModuleLoader
}

// #497: the probe once loaded tesseract.js's own core loader, which picks a core the packaged
// parser does not load, and kept passing while OCR failed in every packaged app. Each fixture has
// every core, full ones included as in dev, minus the one a case removes.
describe("the packaged-app probe's OCR worker check", () => {
  it("loads the OCR worker's modules and both of its cores through tesseract.js", () => {
    expect(() =>
      assertTesseractWorkerLoads(loaderResolvingTesseractTo(tesseractFixture({}))),
    ).not.toThrow()
  })

  it.each([
    ['tesseract-core-relaxedsimd-lstm.js', /tesseract-core-relaxedsimd-lstm/u],
    ['tesseract-core-lstm.js', /tesseract-core-lstm/u],
  ])("fails when the OCR worker's core %s does not load", (missingCore, error) => {
    expect(() =>
      assertTesseractWorkerLoads(loaderResolvingTesseractTo(tesseractFixture({ missingCore }))),
    ).toThrow(error)
  })

  it.each([
    'tesseract.js/src/worker-script/index.js',
    'tesseract.js/src/worker-script/node/gunzip.js',
    'tesseract.js/src/worker-script/node/cache.js',
    'wasm-feature-detect/index.js',
  ])("fails when the OCR worker's module %s does not load", (missingFile) => {
    expect(() =>
      assertTesseractWorkerLoads(loaderResolvingTesseractTo(tesseractFixture({ missingFile }))),
    ).toThrow(/Cannot find module/u)
  })

  it("fails when an OCR worker's core is not a Tesseract core", () => {
    const tesseractEntry = tesseractFixture({ notACore: 'tesseract-core-lstm.js' })

    expect(() => assertTesseractWorkerLoads(loaderResolvingTesseractTo(tesseractEntry))).toThrow(
      'tesseract.js-core/tesseract-core-lstm is not a Tesseract core.',
    )
  })

  it('starts the OCR worker entry and its core, as the packaged app runs them', async () => {
    const tesseractEntry = createRequire(import.meta.url).resolve('tesseract.js')

    await expect(
      assertOcrWorkerEntryStarts(loaderResolvingTesseractTo(tesseractEntry)),
    ).resolves.toBeUndefined()
  })

  it.each([
    [{ missingCore: 'tesseract-core-relaxedsimd-lstm.js' }, /Cannot find module/u],
    [{ notACore: 'tesseract-core-relaxedsimd-lstm.js' }, /not a core/u],
  ])('fails when the OCR worker entry cannot start its core (%o)', async (fixture, error) => {
    const loader = loaderResolvingTesseractTo(tesseractFixture(fixture))

    await expect(assertOcrWorkerEntryStarts(loader)).rejects.toThrow(error)
  })
})
