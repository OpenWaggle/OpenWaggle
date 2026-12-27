import { isObjectValue } from '@shared/utils/object-shape'
import type JSZip from 'jszip'
import { platformPath } from '../../platform/platform-services'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../utils/main-lazy-module-file'
import { JSZIP_MODULE_FILE_NAME } from '../../utils/main-lazy-module-file-names'
import { lazyModule } from '../../utils/lazy-module'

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

declare const __OW_MAIN_LAZY_MODULES__: boolean | undefined

/**
 * JSZip, loaded on the first archive read or write. A built app keeps it in a file of its own
 * beside the main bundle, so no process reads or compiles it at startup (main-lazy-module-file-names.ts);
 * the build sets `__OW_MAIN_LAZY_MODULES__` and so drops the import below, and with it the
 * package, from the main bundle. Anything else that runs this source, such as a test, imports the
 * package. A load that fails rejects and is tried again on the next call.
 */
export const loadJsZip = lazyModule<typeof JSZip>(async () =>
  typeof __OW_MAIN_LAZY_MODULES__ === 'undefined'
    ? (await import('jszip')).default
    : loadJsZipModule().JSZip,
)

/** Reads a zip archive from its bytes with JSZip, loading JSZip first. */
export async function loadZipArchive(data: Uint8Array) {
  const JsZip = await loadJsZip()
  return JsZip.loadAsync(data)
}
