import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { loadUndiciModule, type UndiciModuleRuntime } from '../undici-module'
import { UNDICI_MODULE_FILE_NAME } from '../undici-module-file'

const EMITTED_FILE = '/app/out/main/undici-module.js'

/** The exports the main bundle's code reads from undici, each a class or function of its own. */
function undiciExports() {
  return {
    Agent: class Agent {},
    Dispatcher1Wrapper: class Dispatcher1Wrapper {},
    Client: class Client {},
    Pool: class Pool {},
    EnvHttpProxyAgent: class EnvHttpProxyAgent {},
    setGlobalDispatcher: () => undefined,
    install: () => undefined,
    fetch: () => Promise.resolve(new Response()),
  }
}

function runtime(exports: unknown = undiciExports()) {
  const steps: string[] = []
  const deferred: (() => void)[] = []
  const requireFile = vi.fn((_file: string) => {
    steps.push('require the file')
    return exports
  })
  const flushCompileCache = vi.fn(() => undefined)
  return {
    steps,
    deferred,
    requireFile,
    flushCompileCache,
    runtime: {
      requireFile,
      flushCompileCache,
      defer: (work: () => void) => {
        deferred.push(work)
      },
      loadNodeFetch: () => {
        steps.push("load Node's fetch")
      },
    } satisfies UndiciModuleRuntime,
  }
}

describe('loading the emitted undici module', () => {
  it('requires the file beside the main bundle and returns its exports', () => {
    const exports = undiciExports()
    const node = runtime(exports)

    expect(loadUndiciModule(undefined, node.runtime)).toBe(exports)

    const [file] = node.requireFile.mock.calls[0] ?? []
    expect(path.basename(String(file))).toBe(UNDICI_MODULE_FILE_NAME)
    expect(path.isAbsolute(String(file))).toBe(true)
  })

  // A secure MCP fetch, Pi's dispatcher code and the web search fork read these in the middle of a
  // Run: a file without one would fail it there.
  it.each([
    ['no Dispatcher1Wrapper', { ...undiciExports(), Dispatcher1Wrapper: undefined }],
    ['no fetch', { ...undiciExports(), fetch: undefined }],
    ['an EnvHttpProxyAgent that is not a class', { ...undiciExports(), EnvHttpProxyAgent: {} }],
    ['a class for its exports', undiciExports().Agent],
  ])('refuses a file with %s', (_shape, exports) => {
    const node = runtime(exports)

    expect(() => loadUndiciModule(EMITTED_FILE, node.runtime)).toThrow(
      `${EMITTED_FILE} is not the undici module the main build emits.`,
    )
    expect(node.deferred).toEqual([])
  })

  // undici sets the global dispatcher Node's own fetch reads when it loads, unless one is set
  // (its lib/global.js). Loaded before Node's fetch, its default Agent (HTTP/2 allowed in undici
  // 8) would take over every fetch in the process from the moment an MCP server first connects.
  it("loads Node's own fetch before the file, so the file never replaces Node's fetch dispatcher", () => {
    const node = runtime()

    loadUndiciModule(EMITTED_FILE, node.runtime)

    expect(node.steps).toEqual(["load Node's fetch", 'require the file'])
  })

  // A Session Host is killed, never exits: without this write it would compile undici every start.
  it('writes the compile cache after the load, off the path of the request that asked', () => {
    const node = runtime()

    loadUndiciModule(EMITTED_FILE, node.runtime)

    expect(node.flushCompileCache).not.toHaveBeenCalled()
    for (const work of node.deferred) work()
    expect(node.flushCompileCache).toHaveBeenCalledTimes(1)
  })
})
