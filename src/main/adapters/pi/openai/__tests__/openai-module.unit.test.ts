import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { MainLazyModuleFileRuntime } from '../../../../utils/main-lazy-module-file'
import { loadOpenAiModule } from '../openai-module'
import { OPENAI_MODULE_FILE_NAME } from '../../../../utils/main-lazy-module-file-names'

const EMITTED_FILE = '/app/out/main/openai-module.js'

class OpenAI {}
class AzureOpenAI extends OpenAI {}

function runtime(exports: unknown = { default: OpenAI, OpenAI, AzureOpenAI }) {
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

describe('loading the emitted OpenAI SDK module', () => {
  it('requires the file beside the main bundle and returns the classes Pi imports', () => {
    const node = runtime()

    const sdk = loadOpenAiModule(undefined, node.runtime)

    expect(sdk.default).toBe(OpenAI)
    expect(sdk.AzureOpenAI).toBe(AzureOpenAI)
    const [file] = node.requireFile.mock.calls[0] ?? []
    expect(path.basename(String(file))).toBe(OPENAI_MODULE_FILE_NAME)
    expect(path.isAbsolute(String(file))).toBe(true)
  })

  // Pi constructs the client in the middle of a Run: a file without the class would fail it there.
  it.each([
    ['no default export', { AzureOpenAI }],
    ['no AzureOpenAI', { default: OpenAI }],
    ['an AzureOpenAI that is not a class', { default: OpenAI, AzureOpenAI: {} }],
    ['no exports object', OpenAI],
  ])('refuses a file with %s', (_shape, exports) => {
    const node = runtime(exports)

    expect(() => loadOpenAiModule(EMITTED_FILE, node.runtime)).toThrow(
      `${EMITTED_FILE} is not the OpenAI SDK module the main build emits.`,
    )
    expect(node.deferred).toEqual([])
  })

  // A Session Host is killed, never exits: without this write it would compile the SDK every start.
  it('writes the compile cache after the load, off the path of the request that asked', () => {
    const node = runtime()

    loadOpenAiModule(EMITTED_FILE, node.runtime)

    expect(node.flushCompileCache).not.toHaveBeenCalled()
    for (const work of node.deferred) work()
    expect(node.flushCompileCache).toHaveBeenCalledTimes(1)
  })
})
