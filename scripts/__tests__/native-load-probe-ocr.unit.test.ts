import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nativeLoadProbeMain, runNativeLoadProbe } from '../native-load-probe'
import { assertOcrWorkerEntryStarts, assertTesseractWorkerLoads } from '../native-ocr-probe'
import { packagedPtyProbeInvocation } from '../packaged-native-probe'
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
      assertOcrWorkerEntryStarts(path.join(ENTRIES, 'starts.ts')),
    ).resolves.toBeUndefined()
  })

  it.each([
    ['rejects.ts', /OCR worker entry: Error: Cannot find module/u],
    // tesseract.js does not catch a core that fails to start (a missing or corrupt .wasm).
    ['core-fails.ts', 'The core WASM failed to start.'],
    ['missing.ts', "Cannot find module './worker-script'"],
  ])('fails when the entry %s cannot start its core', async (entry, error) => {
    await expect(assertOcrWorkerEntryStarts(path.join(ENTRIES, entry))).rejects.toThrow(error)
  })

  it('starts an entry given relative to the working directory, as the packaged smoke gives it', async () => {
    const entry = path.relative(process.cwd(), path.join(ENTRIES, 'starts.ts'))

    await expect(assertOcrWorkerEntryStarts(entry)).resolves.toBeUndefined()
  })

  it('gives up on an entry that never answers', async () => {
    const timeoutMs = 200

    await expect(
      assertOcrWorkerEntryStarts(path.join(ENTRIES, 'silent.ts'), timeoutMs),
    ).rejects.toThrow(`did not start its core within ${timeoutMs} ms`)
  })

  const workerEntries = {
    mainDirectory: '/app.asar/out/main',
    parserFixtures: '/workspace/tests/fixtures/attachments/parser-probe',
    nodeExecutable: '/usr/local/bin/node',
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

// #545: the command line is what packaged-app:smoke and the native rebuild actually pass, so the
// probe's own argument handling decides whether the worker entries start at all.
describe("the native load probe's command line", () => {
  function steps() {
    const order: string[] = []
    return {
      order,
      assertModules: vi.fn(async (_mode: string) => {
        order.push('modules')
      }),
      startWorkerEntries: vi.fn(async (_probe: typeof workerEntriesOfSmoke) => {
        order.push('workers')
      }),
    }
  }

  const smoke = packagedPtyProbeInvocation(
    '/release/OpenWaggle.app',
    '/release/OpenWaggle.app/Contents/Resources/app.asar',
    '/workspace',
    'darwin',
    '/usr/local/bin/node',
  )
  const workerEntriesOfSmoke = {
    mainDirectory: '/release/OpenWaggle.app/Contents/Resources/app.asar/out/main',
    parserFixtures: '/workspace/tests/fixtures/attachments/parser-probe',
    nodeExecutable: '/usr/local/bin/node',
  }

  it("starts the app's worker entries from the arguments packaged-app:smoke passes", async () => {
    const probe = steps()

    await nativeLoadProbeMain([smoke.command, ...smoke.args], probe, 'darwin')

    expect(probe.assertModules).toHaveBeenCalledWith(
      'electron',
      expect.any(Function),
      'darwin',
      '/usr/local/bin/node',
      'runtime',
      expect.any(Function),
    )
    expect(probe.startWorkerEntries).toHaveBeenCalledWith(workerEntriesOfSmoke)
    expect(probe.order).toEqual(['modules', 'workers'])
  })

  it('hands every stage absolute paths when the smoke passes a relative asar path', async () => {
    const probe = steps()
    const relative = packagedPtyProbeInvocation(
      'dist/mac-arm64/OpenWaggle.app',
      'dist/mac-arm64/OpenWaggle.app/Contents/Resources/app.asar',
      '/workspace',
      'darwin',
      '/usr/local/bin/node',
    )

    await nativeLoadProbeMain([relative.command, ...relative.args], probe, 'darwin')

    expect(probe.startWorkerEntries).toHaveBeenCalledWith({
      mainDirectory: path.resolve(
        'dist/mac-arm64/OpenWaggle.app/Contents/Resources/app.asar/out/main',
      ),
      parserFixtures: '/workspace/tests/fixtures/attachments/parser-probe',
      nodeExecutable: '/usr/local/bin/node',
    })
  })

  it('starts none from the native rebuild, whose probe runs before the main build', async () => {
    const probe = steps()

    await nativeLoadProbeMain(
      ['electron', 'probe.mjs', 'electron', '/workspace', '/usr/local/bin/node'],
      probe,
      'darwin',
    )

    expect(probe.assertModules).toHaveBeenCalledTimes(1)
    expect(probe.startWorkerEntries).not.toHaveBeenCalled()
  })

  it('refuses an unknown mode, and a main directory without the probe documents', async () => {
    await expect(nativeLoadProbeMain(['node', 'probe.mjs', 'deno'], steps())).rejects.toThrow(
      'Usage: native-load-probe.ts',
    )
    const withoutDocuments = [smoke.command, ...smoke.args.slice(0, -1)]
    const probe = steps()
    await expect(nativeLoadProbeMain(withoutDocuments, probe, 'darwin')).rejects.toThrow(
      'a main directory needs the parser probe documents too',
    )
    expect(probe.assertModules).not.toHaveBeenCalled()
  })
})
