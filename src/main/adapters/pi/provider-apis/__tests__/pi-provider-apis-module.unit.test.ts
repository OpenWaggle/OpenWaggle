import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { MainLazyModuleFileRuntime } from '../../../../utils/main-lazy-module-file'
import { loadPiProviderApi, piProviderApiExports } from '../pi-provider-apis-module'
import type { PiProviderApisPeers } from '../pi-provider-apis-module-contract'
import { PI_PROVIDER_APIS_MODULE_FILE_NAME } from '../pi-provider-apis-module-file'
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

describe("the main build's stand-in for one provider API", () => {
  it('returns the API module when the file loads', () => {
    expect(piProviderApiExports(API, EMITTED_FILE, runtime().runtime)).toBe(API_EXPORTS)
  })

  // Rolldown keeps a stand-in's exports after one evaluation, so they must not be an empty object.
  it("fails every read with the load's own error while the file cannot load", () => {
    const missing = new Error(`Cannot find module '${EMITTED_FILE}'`)
    const node = runtime()
    node.requireFile.mockImplementation(() => {
      throw missing
    })

    const exports = piProviderApiExports(API, EMITTED_FILE, node.runtime)

    expect(() => Reflect.get(exports, 'stream')).toThrow(missing)
    expect(() => Reflect.get(exports, 'stream')).toThrow(missing)
    expect(() => Object.keys(exports)).toThrow(missing)
    expect(() => '__esModule' in exports).toThrow(missing)
  })

  it('reads the API once the file loads again', () => {
    const node = runtime()
    node.requireFile.mockImplementationOnce(() => {
      throw new Error('Cannot find module')
    })

    const exports = piProviderApiExports(API, EMITTED_FILE, node.runtime)

    expect(Reflect.get(exports, 'stream')).toBe(API_EXPORTS.stream)
    expect(Object.keys(exports)).toEqual(['stream', 'streamSimple'])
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
