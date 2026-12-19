import path from 'node:path'
import { JSZIP_MODULE_FILE_NAME } from '../../src/main/adapters/jszip/jszip-module-file'
import { PLIST_MODULE_FILE_NAME } from '../../src/main/adapters/plist/plist-module-file'
import type { MainLazyModule } from './main-lazy-modules'

/**
 * Two file format packages, as main lazy modules (`MainLazyModule` in main-lazy-modules.ts). Only
 * OpenWaggle's own code imports them, and only when a person imports syntax resources or exports
 * a Session bundle, so the code that needs one calls a typed loader, which requires the file in a
 * built app and imports the package anywhere else (`__OW_MAIN_LAZY_MODULES__`).
 */

/** The plist parser (src/main/adapters/plist/plist-module-file.ts) with the XML packages it brings. */
export const PLIST_LAZY_MODULE: MainLazyModule = {
  entry: path.resolve('src/main/adapters/plist/plist-module-entry.ts'),
  fileName: PLIST_MODULE_FILE_NAME,
  external: [],
  owns: ['plist', '@xmldom/xmldom', 'xmlbuilder'],
}

/** JSZip (src/main/adapters/jszip/jszip-module-file.ts) with the deflate and promise packages only it brings. */
export const JSZIP_LAZY_MODULE: MainLazyModule = {
  entry: path.resolve('src/main/adapters/jszip/jszip-module-entry.ts'),
  fileName: JSZIP_MODULE_FILE_NAME,
  external: [],
  owns: ['jszip', 'pako', 'lie', 'immediate', 'setimmediate'],
}

export const FILE_FORMAT_LAZY_MODULES: readonly MainLazyModule[] = [
  PLIST_LAZY_MODULE,
  JSZIP_LAZY_MODULE,
]
