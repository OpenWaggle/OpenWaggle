import { isObjectValue } from '@shared/utils/object-shape'
import type JSZip from 'jszip'
import { platformPath } from '../../platform/platform-services'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../utils/main-lazy-module-file'
import { JSZIP_MODULE_FILE_NAME } from './jszip-module-file'

/** What the emitted file exports (jszip-module-entry.ts). */
export interface JsZipModule {
  readonly JSZip: typeof JSZip
}

function isJsZipModule(value: unknown): value is JsZipModule {
  if (!isObjectValue(value) || !('JSZip' in value) || typeof value.JSZip !== 'function') {
    return false
  }
  return typeof Reflect.get(value.JSZip, 'loadAsync') === 'function'
}

/**
 * Loads the emitted JSZip module from beside the main bundle, writing its compile cache entry
 * after the load (main-lazy-module-file.ts), and returns the module.
 */
export function loadJsZipModule(
  file: string = platformPath().join(__dirname, JSZIP_MODULE_FILE_NAME),
  runtime: MainLazyModuleFileRuntime = NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
) {
  return requireMainLazyModuleFile(file, { name: 'JSZip module', is: isJsZipModule }, runtime)
}
