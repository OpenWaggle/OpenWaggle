import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { MainLazyModuleFileRuntime } from '../../../../utils/main-lazy-module-file'
import { loadPiProviderApi, piProviderApiExports } from '../pi-provider-apis-module'
import type { PiProviderApisPeers } from '../pi-provider-apis-module-contract'
import { PI_PROVIDER_APIS_MODULE_FILE_NAME } from '../../../../utils/main-lazy-module-file-names'
import { piProviderApisPeer, providePiProviderApisPeers } from '../pi-provider-apis-module-peers'

const EMITTED_FILE = '/app/out/main/pi-provider-apis-module.js'
const API = 'api/openai-completions.js'
const API_EXPORTS = { stream: () => undefined, streamSimple: () => undefined }
const PEERS: PiProviderApisPeers = { openai: () => ({ default: class {} }) }

function runtime(exports?: unknown) {
  const deferred: (() => void)[] = []
  const loads: { api: string; peers: PiProviderApisPeers }[] = []
  const requireFile = vi.fn<(file: string) => unknown>(
    () =>
      exports ?? {
        loadPiProviderApi: (api: string, peers: PiProviderApisPeers) => {
          loads.push({ api, peers })
          return API_EXPORTS
        },
      },
  )
  return {
    deferred,
    loads,
    requireFile,
    runtime: {
      requireFile,
      flushCompileCache: () => undefined,
      defer: (work: () => void) => {
        deferred.push(work)
      },
    } satisfies MainLazyModuleFileRuntime,
  }
}

describe("loading one of Pi's provider APIs from the emitted file", () => {
  it('requires the file beside the main bundle and returns the API module it asked for', () => {
    const node = runtime()

    expect(loadPiProviderApi(API, undefined, node.runtime)).toBe(API_EXPORTS)

    const [file] = node.requireFile.mock.calls[0] ?? []
    expect(path.basename(String(file))).toBe(PI_PROVIDER_APIS_MODULE_FILE_NAME)
    expect(path.isAbsolute(String(file))).toBe(true)
    expect(node.deferred).toHaveLength(1)
  })

  // The file bundles none of the modules it shares with the main bundle; from source there are none.
  it('hands the file the modules of the main bundle it imports', () => {
    const node = runtime()

    loadPiProviderApi(API, EMITTED_FILE, node.runtime, PEERS)
    loadPiProviderApi(API, EMITTED_FILE, node.runtime)

    expect(node.loads).toEqual([
      { api: API, peers: PEERS },
      { api: API, peers: {} },
    ])
  })

  it('refuses a file that is not the module the build emits', () => {
    const node = runtime({ stream: () => undefined })

    expect(() => loadPiProviderApi(API, EMITTED_FILE, node.runtime)).toThrow(
      `${EMITTED_FILE} is not the Pi provider APIs module`,
    )
  })
})

/**
 * What an `import()` of the API returns in the main build: Rolldown's `__toESM` over the stand-in's
 * exports (rolldown/dist/shared/rolldown-runtime-*.mjs), run again on every `import()`.
 */
function importThroughRolldown(mod: object) {
  const target = {}
  Object.setPrototypeOf(target, Object.getPrototypeOf(mod))
  if (!Reflect.get(mod, '__esModule') || !Object.hasOwn(mod, 'default')) {
    Object.defineProperty(target, 'default', { value: mod, enumerable: true })
  }
  for (const key of Object.getOwnPropertyNames(mod)) {
    if (Object.hasOwn(target, key)) continue
    const descriptor = Object.getOwnPropertyDescriptor(mod, key)
    Object.defineProperty(target, key, {
      get: () => Reflect.get(mod, key),
      enumerable: descriptor?.enumerable ?? true,
    })
  }
  return target
}

function missingFile() {
  const missing = new Error(`Cannot find module '${EMITTED_FILE}'`)
  const node = runtime()
  node.requireFile.mockImplementation(() => {
    throw missing
  })
  return { missing, node }
}

describe("the main build's stand-in for one provider API", () => {
  it('returns the API module when the file loads', () => {
    expect(piProviderApiExports(API, EMITTED_FILE, runtime().runtime)).toBe(API_EXPORTS)
  })

  // Rolldown keeps a stand-in's exports after one evaluation, so they must not be an empty object.
  it("fails every read with the load's own error while the file cannot load", () => {
    const { missing, node } = missingFile()

    const exports = piProviderApiExports(API, EMITTED_FILE, node.runtime)

    expect(() => Reflect.get(exports, 'stream')).toThrow(missing)
    expect(() => Reflect.get(exports, 'stream')).toThrow(missing)
    expect(() => Object.keys(exports)).toThrow(missing)
    expect(() => '__esModule' in exports).toThrow(missing)
  })

  // Each load that fails logs a warning (main-lazy-module-file.ts).
  it('loads the file once for each request that fails', () => {
    const { missing, node } = missingFile()

    const exports = piProviderApiExports(API, EMITTED_FILE, node.runtime)
    expect(() => importThroughRolldown(exports)).toThrow(missing)
    expect(node.requireFile).toHaveBeenCalledTimes(1)

    expect(() => importThroughRolldown(exports)).toThrow(missing)
    expect(node.requireFile).toHaveBeenCalledTimes(2)
  })

  // Each load that succeeds schedules a compile cache flush (main-lazy-module-file.ts).
  it('keeps the API module once the file loads again', () => {
    const node = runtime()
    node.requireFile.mockImplementationOnce(() => {
      throw new Error('Cannot find module')
    })
    const exports = piProviderApiExports(API, EMITTED_FILE, node.runtime)
    expect(() => importThroughRolldown(exports)).toThrow('Cannot find module')

    const api = importThroughRolldown(exports)
    expect(Reflect.get(api, 'stream')).toBe(API_EXPORTS.stream)
    expect(Reflect.get(api, 'streamSimple')).toBe(API_EXPORTS.streamSimple)
    expect(Reflect.get(importThroughRolldown(exports), 'stream')).toBe(API_EXPORTS.stream)
    expect(Object.keys(exports)).toEqual(['stream', 'streamSimple'])

    expect(node.requireFile).toHaveBeenCalledTimes(2)
    expect(node.loads).toHaveLength(1)
    expect(node.deferred).toHaveLength(1)
  })
})

describe('the shared modules inside the emitted file', () => {
  it('gives each import the module the main bundle handed over, read when it is asked for', () => {
    const openai = vi.fn(() => ({ default: class {} }))

    providePiProviderApisPeers({ openai })
    expect(openai).not.toHaveBeenCalled()
    expect(piProviderApisPeer('openai')).toHaveProperty('default')
    expect(() => piProviderApisPeer('@google/genai')).toThrow(
      'The Pi provider APIs module imports @google/genai, which the main bundle did not hand it.',
    )
  })
})
