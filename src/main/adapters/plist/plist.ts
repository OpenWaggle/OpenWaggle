import { lazyModule } from '../../utils/lazy-module'
import { loadPlistModule, type PlistModule } from './plist-module'

declare const __OW_MAIN_LAZY_MODULES__: boolean | undefined

/**
 * The plist parser, loaded on the first TextMate plist import. A built app keeps it in a file of
 * its own beside the main bundle, so no process reads or compiles it at startup
 * (plist-module-file.ts); the build sets `__OW_MAIN_LAZY_MODULES__` and so drops the import below,
 * and with it the package, from the main bundle. Anything else that runs this source, such as a
 * test, imports the package. A load that fails rejects and is tried again on the next call.
 */
export const loadPlist = lazyModule<PlistModule>(async () =>
  typeof __OW_MAIN_LAZY_MODULES__ === 'undefined' ? import('plist') : loadPlistModule(),
)
