import { isObjectValue } from '@shared/utils/object-shape'
import type * as Plist from 'plist'
import { platformPath } from '../../platform/platform-services'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../utils/main-lazy-module-file'
import { PLIST_MODULE_FILE_NAME } from './plist-module-file'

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
