import { lazyModule } from '../../utils/lazy-module'
import { loadUndiciModule, type UndiciModule } from './undici-module'

declare const __OW_MAIN_LAZY_MODULES__: boolean | undefined

let loaded: UndiciModule | undefined

/**
 * The process's undici in a built app: the file the main build emits beside the main bundle
 * (main-lazy-module-file-names.ts), loaded on the first call and the same for every caller after it. Only
 * a built app has the file: code that also runs unbuilt, such as under test, uses `loadUndici`.
 */
export function undiciModule() {
  loaded ??= loadUndiciModule()
  return loaded
}

/**
 * undici for OpenWaggle's own code, loaded on its first use. A built app keeps it in a file of its
 * own beside the main bundle, so no process reads or compiles it at startup. The main build sets
 * `__OW_MAIN_LAZY_MODULES__` and so drops the import of the package from the main bundle. Anything
 * else that runs this source, such as a test, imports the package. A load that fails rejects and
 * is tried again on the next call.
 */
export const loadUndici = lazyModule<UndiciModule>(async () =>
  typeof __OW_MAIN_LAZY_MODULES__ === 'undefined' ? import('undici') : undiciModule(),
)
