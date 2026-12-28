import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { MainLazyModuleFileRuntime } from '../../../../utils/main-lazy-module-file'
import { loadGoogleGenAiModule } from '../google-genai-module'
import { GOOGLE_GENAI_MODULE_FILE_NAME } from '../../../../utils/main-lazy-module-file-names'

const EMITTED_FILE = '/app/out/main/google-genai-module.js'

class GoogleGenAI {}
const ENUMS = {
  ResourceScope: { COLLECTION: 'COLLECTION' },
  FinishReason: { STOP: 'STOP' },
  FunctionCallingConfigMode: { AUTO: 'AUTO' },
  ThinkingLevel: { LOW: 'LOW' },
}

function runtime(exports: unknown = { GoogleGenAI, ...ENUMS, createUserContent: () => ({}) }) {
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

describe('loading the emitted Google GenAI SDK module', () => {
  it('requires the file beside the main bundle and returns the class and enums Pi imports', () => {
    const node = runtime()

    const sdk = loadGoogleGenAiModule(undefined, node.runtime)

    expect(sdk.GoogleGenAI).toBe(GoogleGenAI)
    expect(sdk.FinishReason).toBe(ENUMS.FinishReason)
    const [file] = node.requireFile.mock.calls[0] ?? []
    expect(path.basename(String(file))).toBe(GOOGLE_GENAI_MODULE_FILE_NAME)
    expect(path.isAbsolute(String(file))).toBe(true)
  })

  // Pi reads the enums as soon as it loads its Gemini modules, and constructs the client in a Run.
  it.each([
    ['no GoogleGenAI', { ...ENUMS }],
    ['a GoogleGenAI that is not a class', { ...ENUMS, GoogleGenAI: {} }],
    ['no ThinkingLevel', { GoogleGenAI, ...ENUMS, ThinkingLevel: undefined }],
    ['a FinishReason that is not an enum', { GoogleGenAI, ...ENUMS, FinishReason: 'STOP' }],
    ['a ResourceScope with no members', { GoogleGenAI, ...ENUMS, ResourceScope: {} }],
    ['no exports object', GoogleGenAI],
  ])('refuses a file with %s', (_shape, exports) => {
    const node = runtime(exports)

    expect(() => loadGoogleGenAiModule(EMITTED_FILE, node.runtime)).toThrow(
      `${EMITTED_FILE} is not the Google GenAI SDK module the main build emits.`,
    )
    expect(node.deferred).toEqual([])
  })

  // A Session Host is killed, never exits: without this write it would compile the SDK every start.
  it('writes the compile cache after the load, off the path of the request that asked', () => {
    const node = runtime()

    loadGoogleGenAiModule(EMITTED_FILE, node.runtime)

    expect(node.flushCompileCache).not.toHaveBeenCalled()
    for (const work of node.deferred) work()
    expect(node.flushCompileCache).toHaveBeenCalledTimes(1)
  })
})
