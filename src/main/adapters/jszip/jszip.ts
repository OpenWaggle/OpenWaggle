import type JSZip from 'jszip'
import { lazyModule } from '../../utils/lazy-module'
import { loadJsZipModule } from './jszip-module'

declare const __OW_MAIN_LAZY_MODULES__: boolean | undefined

/**
 * JSZip, loaded on the first archive read or write. A built app keeps it in a file of its own
 * beside the main bundle, so no process reads or compiles it at startup (jszip-module-file.ts);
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
