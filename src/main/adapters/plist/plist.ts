import { isObjectValue } from '@shared/utils/object-shape'
import type * as Plist from 'plist'
import { platformPath } from '../../platform/platform-services'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../utils/main-lazy-module-file'
import { PLIST_MODULE_FILE_NAME } from '../../utils/main-lazy-module-file-names'
import { lazyModule } from '../../utils/lazy-module'

/** What OpenWaggle reads of `plist`: its XML property list parser. */
export type PlistModule = Pick<typeof Plist, 'parse'>

function isPlistModule(value: unknown): value is PlistModule {
  return isObjectValue(value) && 'parse' in value && typeof value.parse === 'function'
}

/**
 * Loads the emitted plist module from beside the main bundle, writing its compile cache entry
 * after the load (main-lazy-module-file.ts), and returns the parser.
 */
export function loadPlistModule(
  file: string = platformPath().join(__dirname, PLIST_MODULE_FILE_NAME),
  runtime: MainLazyModuleFileRuntime = NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
) {
  return requireMainLazyModuleFile(file, { name: 'plist module', is: isPlistModule }, runtime)
}

declare const __OW_MAIN_LAZY_MODULES__: boolean | undefined

/**
 * The plist parser, loaded on the first TextMate plist import. A built app keeps it in a file of
 * its own beside the main bundle, so no process reads or compiles it at startup
 * (main-lazy-module-file-names.ts); the build sets `__OW_MAIN_LAZY_MODULES__` and so drops the import below,
 * and with it the package, from the main bundle. Anything else that runs this source, such as a
 * test, imports the package. A load that fails rejects and is tried again on the next call.
 */
export const loadPlist = lazyModule<PlistModule>(async () =>
  typeof __OW_MAIN_LAZY_MODULES__ === 'undefined' ? import('plist') : loadPlistModule(),
)
