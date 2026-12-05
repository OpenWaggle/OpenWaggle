import path from 'node:path'
import { isObjectValue } from '@shared/utils/object-shape'
import type * as Undici from 'undici'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../utils/main-lazy-module-file'
import { UNDICI_MODULE_FILE_NAME } from './undici-module-file'

export type UndiciModule = typeof Undici

/**
 * What the main bundle's code reads from undici, each a class or a function: the secure MCP fetch
 * (`Agent`, `Dispatcher1Wrapper`), Pi's HTTP dispatcher code (PI_UNDICI_IMPORTS) and the web search
 * fork's Gemini Web reader (`EnvHttpProxyAgent`, `fetch`).
 */
const UNDICI_EXPORTS_READ = [
  'Agent',
  'Dispatcher1Wrapper',
  'Client',
  'Pool',
  'EnvHttpProxyAgent',
  'setGlobalDispatcher',
  'install',
  'fetch',
] as const

function isUndiciModule(value: unknown): value is UndiciModule {
  return (
    isObjectValue(value) &&
    UNDICI_EXPORTS_READ.every((name) => typeof Reflect.get(value, name) === 'function')
  )
}

/** How the main bundle loads the undici file: with Node, or with a test's stand-ins. */
export interface UndiciModuleRuntime extends MainLazyModuleFileRuntime {
  /** Loads Node's own fetch implementation, if nothing in the process has yet. */
  readonly loadNodeFetch: () => void
}

export const NODE_UNDICI_MODULE_RUNTIME: UndiciModuleRuntime = {
  ...NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  // `Headers` is one of the globals Node defines lazily: its first read loads Node's fetch
  // implementation, the bundled undici whose lib/global.js then sets Node's global dispatcher.
  loadNodeFetch: () => {
    Reflect.get(globalThis, 'Headers')
  },
}

/**
 * Loads the emitted undici module from beside the main bundle, writing its compile cache entry
 * after the load (main-lazy-module-file.ts), and returns undici.
 *
 * undici sets the global dispatcher Node's own fetch reads (`Symbol.for('undici.globalDispatcher.1')`)
 * when it loads, unless one is set already. Node's fetch implementation sets it the same way when
 * it first loads. Node's is therefore loaded first: undici loads only when an MCP server, a Gemini
 * Web read or Pi's dispatcher code first needs it, and its default Agent, which allows HTTP/2 in
 * undici 8, would otherwise take over every later fetch in the process from that moment, or not,
 * by which came first.
 */
export function loadUndiciModule(
  file: string = path.join(__dirname, UNDICI_MODULE_FILE_NAME),
  runtime: UndiciModuleRuntime = NODE_UNDICI_MODULE_RUNTIME,
) {
  runtime.loadNodeFetch()
  return requireMainLazyModuleFile(file, { name: 'undici module', is: isUndiciModule }, runtime)
}
