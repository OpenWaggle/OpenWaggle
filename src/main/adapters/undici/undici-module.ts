import { isObjectValue } from '@shared/utils/object-shape'
import type * as Undici from 'undici'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../utils/main-lazy-module-file'
import { platformPath } from '../../platform/platform-services'
import { PI_UNDICI_IMPORTS } from '../pi/undici/pi-undici-imports'
import { UNDICI_MODULE_FILE_NAME } from '../../utils/main-lazy-module-file-names'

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

/** The key the fetch of a Node that bundles undici 7 reads its dispatcher from. */
const NODE_FETCH_DISPATCHER = Symbol.for('undici.globalDispatcher.1')

/** How the main bundle loads the undici file: with Node, or with a test's stand-ins. */
export interface UndiciModuleRuntime extends MainLazyModuleFileRuntime {
  /** The global object: Node's lazily defined `Headers`, and the dispatcher its fetch reads. */
  readonly global: object
}

export const NODE_UNDICI_MODULE_RUNTIME: UndiciModuleRuntime = {
  ...NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  global: globalThis,
}

/**
 * Loads the emitted undici module from beside the main bundle, writing its compile cache entry
 * after the load (main-lazy-module-file.ts), and returns undici, leaving Node's own fetch on the
 * dispatcher it had.
 *
 * undici 8 keeps its global dispatcher under `Symbol.for('undici.globalDispatcher.2')`. When it
 * loads and finds none there, it makes its own Agent, which allows HTTP/2, that dispatcher, and
 * replaces the one under `.1` with a wrapper of it. `.1` is the key the fetch of a Node that
 * bundles undici 7 reads (Node 24, Electron 45), and undici loads only when an MCP server or a
 * Gemini Web read first needs it, so from that moment every fetch in the process would run on
 * undici 8. Two steps keep that from happening:
 *
 * - Node's fetch is loaded first. Its bundled undici sets `.1`, and one of 7.28 or later (Node
 *   24.18; Electron 45 has 7.30) sets `.2` as well, so undici 8 leaves both alone. Node 26 bundles
 *   undici 8 itself: it sets both keys and its fetch reads `.2`.
 * - The dispatcher under `.1` is put back after the file loaded, for a Node that sets only `.1`
 *   (7.21 in Node 24.14, which CI runs). undici 8 keeps the Agent it made under `.2`, for its own
 *   `fetch` when a caller passes no dispatcher.
 *
 * pi-main-bundle:smoke checks the result in Node and in Electron, in a process whose first use of
 * fetch or undici is this function (scripts/support/pi-main-bundle-undici-dispatcher-smoke.ts).
 */
export function loadUndiciModule(
  file: string = platformPath().join(__dirname, UNDICI_MODULE_FILE_NAME),
  runtime: UndiciModuleRuntime = NODE_UNDICI_MODULE_RUNTIME,
) {
  // `Headers` is one of the globals Node defines lazily: its first read loads Node's fetch
  // implementation, whose bundled undici then sets the dispatcher.
  Reflect.get(runtime.global, 'Headers')
  const dispatcher: unknown = Reflect.get(runtime.global, NODE_FETCH_DISPATCHER)
  try {
    return requireMainLazyModuleFile(file, { name: 'undici module', is: isUndiciModule }, runtime)
  } finally {
    if (dispatcher !== undefined) Reflect.set(runtime.global, NODE_FETCH_DISPATCHER, dispatcher)
  }
}
