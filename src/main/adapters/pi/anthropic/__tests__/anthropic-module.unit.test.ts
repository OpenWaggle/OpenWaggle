import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { MainLazyModuleFileRuntime } from '../../../../utils/main-lazy-module-file'
import { loadAnthropicModule } from '../anthropic-module'
import { ANTHROPIC_MODULE_FILE_NAME } from '../../../../utils/main-lazy-module-file-names'

const EMITTED_FILE = '/app/out/main/anthropic-module.js'

class Anthropic {}

function runtime(exports: unknown = { default: Anthropic, Anthropic, toFile: () => undefined }) {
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

describe('loading the emitted Anthropic SDK module', () => {
  it('requires the file beside the main bundle and returns the class Pi imports', () => {
    const node = runtime()

    const sdk = loadAnthropicModule(undefined, node.runtime)

    expect(sdk.default).toBe(Anthropic)
    const [file] = node.requireFile.mock.calls[0] ?? []
    expect(path.basename(String(file))).toBe(ANTHROPIC_MODULE_FILE_NAME)
    expect(path.isAbsolute(String(file))).toBe(true)
  })

  // Pi subclasses the class as soon as it loads its Anthropic module: a file without it would
  // fail the Run that asked.
  it.each([
    ['no default export', { Anthropic }],
    ['a default export that is not a class', { default: {} }],
    ['no exports object', Anthropic],
  ])('refuses a file with %s', (_shape, exports) => {
    const node = runtime(exports)

    expect(() => loadAnthropicModule(EMITTED_FILE, node.runtime)).toThrow(
      `${EMITTED_FILE} is not the Anthropic SDK module the main build emits.`,
    )
    expect(node.deferred).toEqual([])
  })

  // A Session Host is killed, never exits: without this write it would compile the SDK every start.
  it('writes the compile cache after the load, off the path of the request that asked', () => {
    const node = runtime()

    loadAnthropicModule(EMITTED_FILE, node.runtime)

    expect(node.flushCompileCache).not.toHaveBeenCalled()
    for (const work of node.deferred) work()
    expect(node.flushCompileCache).toHaveBeenCalledTimes(1)
  })
})
