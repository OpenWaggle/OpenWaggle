import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { MainLazyModuleFileRuntime } from '../../../../utils/main-lazy-module-file'
import { loadJitiModule } from '../jiti-module'
import { JITI_MODULE_FILE_NAME } from '../../../../utils/main-lazy-module-file-names'

const EMITTED_FILE = '/app/out/main/jiti-module.js'

function createJiti() {
  return { import: () => Promise.resolve(undefined) }
}

function runtime(exports: unknown = { createJiti, default: createJiti }) {
  const deferred: (() => void)[] = []
  const requireFile = vi.fn((_file: string) => exports)
  const flushCompileCache = vi.fn(() => undefined)
  return {
    deferred,
    requireFile,
    flushCompileCache,
    runtime: {
      requireFile,
      flushCompileCache,
      defer: (work: () => void) => {
        deferred.push(work)
      },
    } satisfies MainLazyModuleFileRuntime,
  }
}

describe('loading the emitted jiti module', () => {
  it('requires the file beside the main bundle and returns its createJiti', () => {
    const node = runtime()

    expect(loadJitiModule(undefined, node.runtime)).toBe(createJiti)

    const [file] = node.requireFile.mock.calls[0] ?? []
    expect(path.basename(String(file))).toBe(JITI_MODULE_FILE_NAME)
    expect(path.isAbsolute(String(file))).toBe(true)
  })

  // Pi calls the export for every extension it loads from a file, after the import resolved.
  it.each([
    ['no createJiti', { default: createJiti }],
    ['a createJiti that is not a function', { createJiti: {} }],
    ['no exports object', createJiti],
  ])('refuses a file with %s', (_shape, exports) => {
    const node = runtime(exports)

    expect(() => loadJitiModule(EMITTED_FILE, node.runtime)).toThrow(
      `${EMITTED_FILE} is not the jiti module the main build emits.`,
    )
    expect(node.deferred).toEqual([])
  })

  // A Session Host is killed, never exits: without this write it would compile 1.7 MB on every start.
  it('writes the compile cache after the load, off the path of the extension load that asked', () => {
    const node = runtime()

    loadJitiModule(EMITTED_FILE, node.runtime)

    expect(node.flushCompileCache).not.toHaveBeenCalled()
    for (const work of node.deferred) work()
    expect(node.flushCompileCache).toHaveBeenCalledTimes(1)
  })
})
