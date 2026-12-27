import { isObjectValue } from '@shared/utils/object-shape'
import type * as Yauzl from 'yauzl'
import { platformPath } from '../../platform/platform-services'
import { lazyModule } from '../../utils/lazy-module'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../utils/main-lazy-module-file'
import { YAUZL_MODULE_FILE_NAME } from '../../utils/main-lazy-module-file-names'

/** What OpenWaggle reads of `yauzl`: opening an archive held in memory. */
export type YauzlModule = Pick<typeof Yauzl, 'fromBuffer' | 'fromBufferPromise'>

function isYauzlModule(value: unknown): value is YauzlModule {
  return (
    isObjectValue(value) &&
    'fromBuffer' in value &&
    typeof value.fromBuffer === 'function' &&
    'fromBufferPromise' in value &&
    typeof value.fromBufferPromise === 'function'
  )
}

/**
 * Loads the emitted yauzl module from beside the main bundle, writing its compile cache entry
 * after the load (main-lazy-module-file.ts), and returns it.
 */
export function loadYauzlModule(
  file: string = platformPath().join(__dirname, YAUZL_MODULE_FILE_NAME),
  runtime: MainLazyModuleFileRuntime = NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
) {
  return requireMainLazyModuleFile(file, { name: 'yauzl module', is: isYauzlModule }, runtime)
}

declare const __OW_MAIN_LAZY_MODULES__: boolean | undefined

/**
 * yauzl, loaded on the first archive read. A built app keeps it in a file of its own beside the
 * main bundle, so no process reads or compiles it at startup (main-lazy-module-file-names.ts); the build sets
 * `__OW_MAIN_LAZY_MODULES__` and so drops the import below, and with it the package, from the main
 * bundle. Anything else that runs this source, such as a test, imports the package. A load that
 * fails rejects and is tried again on the next call.
 */
export const loadYauzl = lazyModule<YauzlModule>(async () =>
  typeof __OW_MAIN_LAZY_MODULES__ === 'undefined' ? import('yauzl') : loadYauzlModule(),
)
