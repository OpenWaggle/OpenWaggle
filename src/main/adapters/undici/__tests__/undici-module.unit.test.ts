import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { loadUndiciModule, type UndiciModuleRuntime } from '../undici-module'
import { UNDICI_MODULE_FILE_NAME } from '../../../utils/main-lazy-module-file-names'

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

const NODE_FETCH_DISPATCHER = Symbol.for('undici.globalDispatcher.1')
const NODE_DISPATCHER = { name: "Node's own Agent" }
const UNDICI_DISPATCHER = { name: "a wrapper of undici 8's Agent" }

interface RuntimeOptions {
  readonly exports?: unknown
  /** Whether loading the runtime's fetch sets a dispatcher, as Node's does. Defaults to true. */
  readonly fetchSetsDispatcher?: boolean
  /** Whether the file replaces that dispatcher when it loads, as undici 8 does on an older Node. */
  readonly fileReplacesDispatcher?: boolean
}

function runtime(options: RuntimeOptions = {}) {
  const steps: string[] = []
  const deferred: (() => void)[] = []
  const global = {
    // Node defines `Headers` lazily: its first read loads Node's fetch, which sets its dispatcher.
    get Headers() {
      steps.push("load Node's fetch")
      if (options.fetchSetsDispatcher !== false) {
        Reflect.set(global, NODE_FETCH_DISPATCHER, NODE_DISPATCHER)
      }
      return Headers
    },
  }
  const requireFile = vi.fn((_file: string) => {
    steps.push('require the file')
    if (options.fileReplacesDispatcher === true) {
      Reflect.set(global, NODE_FETCH_DISPATCHER, UNDICI_DISPATCHER)
    }
    return 'exports' in options ? options.exports : undiciExports()
  })
  const flushCompileCache = vi.fn(() => undefined)
  return {
    steps,
    deferred,
    requireFile,
    flushCompileCache,
    dispatcher: () => {
      const dispatcher: unknown = Reflect.get(global, NODE_FETCH_DISPATCHER)
      return dispatcher
    },
    runtime: {
      requireFile,
      flushCompileCache,
      defer: (work: () => void) => {
        deferred.push(work)
      },
      global,
    } satisfies UndiciModuleRuntime,
  }
}

describe('loading the emitted undici module', () => {
  it('requires the file beside the main bundle and returns its exports', () => {
    const exports = undiciExports()
    const node = runtime({ exports })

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
    const node = runtime({ exports })

    expect(() => loadUndiciModule(EMITTED_FILE, node.runtime)).toThrow(
      `${EMITTED_FILE} is not the undici module the main build emits.`,
    )
    expect(node.deferred).toEqual([])
  })

  // undici 8 makes its own Agent (HTTP/2 allowed) the dispatcher Node's fetch reads when it loads
  // before Node's fetch does, so every fetch in the process would move to it the moment an MCP
  // server first connects.
  it("loads Node's own fetch before the file, so the dispatcher of Node's fetch is set first", () => {
    const node = runtime()

    loadUndiciModule(EMITTED_FILE, node.runtime)

    expect(node.steps).toEqual(["load Node's fetch", 'require the file'])
    expect(node.dispatcher()).toBe(NODE_DISPATCHER)
  })

  // A Node whose bundled undici sets no dispatcher under undici 8's own key (7.21 in Node 24.14,
  // which CI runs): undici 8 finds none of its kind and replaces the one Node's fetch reads.
  it("puts the dispatcher of Node's fetch back when the file replaced it", () => {
    const node = runtime({ fileReplacesDispatcher: true })

    loadUndiciModule(EMITTED_FILE, node.runtime)

    expect(node.dispatcher()).toBe(NODE_DISPATCHER)
  })

  it('puts it back when the file replaced it and is then refused, too', () => {
    const node = runtime({ fileReplacesDispatcher: true, exports: {} })

    expect(() => loadUndiciModule(EMITTED_FILE, node.runtime)).toThrow('is not the undici module')

    expect(node.dispatcher()).toBe(NODE_DISPATCHER)
  })

  // Not Node: nothing sets a dispatcher when `Headers` is read, so there is none to put back.
  it('leaves the dispatcher the file set where the runtime had set none', () => {
    const node = runtime({ fetchSetsDispatcher: false, fileReplacesDispatcher: true })

    loadUndiciModule(EMITTED_FILE, node.runtime)

    expect(node.dispatcher()).toBe(UNDICI_DISPATCHER)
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
