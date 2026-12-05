import path from 'node:path'
import { isObjectValue } from '@shared/utils/object-shape'
import type * as Undici from 'undici'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../utils/main-lazy-module-file'
import { PI_UNDICI_IMPORTS } from '../pi/undici/pi-undici-imports'
import { UNDICI_MODULE_FILE_NAME } from './undici-module-file'

/**
 * What the main bundle's code reads from undici, each a class or a function: the secure MCP fetch
 * (`Agent`, `Dispatcher1Wrapper`), Pi's HTTP dispatcher code (PI_UNDICI_IMPORTS) and the web search
 * fork's Gemini Web reader (`EnvHttpProxyAgent`, `fetch`).
 */
const UNDICI_EXPORTS_READ = {
  ...PI_UNDICI_IMPORTS,
  Agent: 'class',
  Dispatcher1Wrapper: 'class',
  fetch: 'function',
} as const

/** undici as the loader checked it: the exports above, and no other. */
export type UndiciModule = Pick<typeof Undici, keyof typeof UNDICI_EXPORTS_READ>

function isUndiciModule(value: unknown): value is UndiciModule {
  return (
    isObjectValue(value) &&
    Object.keys(UNDICI_EXPORTS_READ).every((name) => typeof Reflect.get(value, name) === 'function')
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
  // implementation, the bundled undici whose lib/global.js then sets Node's global dispatchers.
  loadNodeFetch: () => {
    Reflect.get(globalThis, 'Headers')
  },
}

/**
 * Loads the emitted undici module from beside the main bundle, writing its compile cache entry
 * after the load (main-lazy-module-file.ts), and returns undici.
 *
 * undici 8 makes its own Agent, which allows HTTP/2, the global dispatcher when it loads and finds
 * none under `Symbol.for('undici.globalDispatcher.2')`, and then also replaces the one Node's own
 * fetch reads (`.1`) with a wrapper of that Agent. Node's fetch implementation, its bundled
 * undici, sets both keys when it first loads. Node's is therefore loaded first: undici loads only
 * when an MCP server or a Gemini Web read first needs it, and which of the two came first would
 * otherwise decide what every later fetch in the process runs on. This holds while Node's bundled
 * undici sets the `.2` key, which pi-main-bundle:smoke checks in Node and in Electron
 * (scripts/support/pi-main-bundle-undici-dispatcher-smoke.ts).
 */
export function loadUndiciModule(
  file: string = path.join(__dirname, UNDICI_MODULE_FILE_NAME),
  runtime: UndiciModuleRuntime = NODE_UNDICI_MODULE_RUNTIME,
) {
  runtime.loadNodeFetch()
  return requireMainLazyModuleFile(file, { name: 'undici module', is: isUndiciModule }, runtime)
}
