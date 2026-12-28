import { isObjectValue } from '@shared/utils/object-shape'
import type FastGlobFunction from 'fast-glob'
import micromatch from 'micromatch'
import { platformPath } from '../../platform/platform-services'
import { lazyModule } from '../../utils/lazy-module'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../utils/main-lazy-module-file'
import { FAST_GLOB_MODULE_FILE_NAME } from '../../utils/main-lazy-module-file-names'
import { type FastGlobPeers } from './fast-glob-module-file'

declare const __OW_MAIN_LAZY_MODULES__: boolean | undefined

/** fast-glob's function, which is all OpenWaggle calls of it. */
export type FastGlob = typeof FastGlobFunction

/** What the emitted file exports (fast-glob-module-entry.ts). */
interface FastGlobModule {
  readonly loadFastGlob: (peers: FastGlobPeers) => Promise<FastGlob>
}

/** The main bundle's own copy of the packages the emitted file leaves out. */
const FAST_GLOB_PEERS: FastGlobPeers = { micromatch }

function isFastGlobModule(value: unknown): value is FastGlobModule {
  return isObjectValue(value) && 'loadFastGlob' in value && typeof value.loadFastGlob === 'function'
}

/**
 * Loads the emitted fast-glob module from beside the main bundle, writing its compile cache entry
 * after the load (main-lazy-module-file.ts), and hands it the peer packages.
 */
export function loadFastGlobModule(
  file: string = platformPath().join(__dirname, FAST_GLOB_MODULE_FILE_NAME),
  runtime: MainLazyModuleFileRuntime = NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
) {
  const loaded = requireMainLazyModuleFile(
    file,
    { name: 'fast-glob module', is: isFastGlobModule },
    runtime,
  )
  return loaded.loadFastGlob(FAST_GLOB_PEERS)
}

/**
 * fast-glob, loaded on the first glob. A built app keeps it in a file of its own beside the main
 * bundle, so no process reads or compiles it at startup (fast-glob-module-file.ts); the build sets
 * `__OW_MAIN_LAZY_MODULES__` and so drops the import below, and with it the package, from the main
 * bundle. Anything else that runs this source, such as a test, imports the package. A load that
 * fails rejects and is tried again on the next call.
 */
export const loadFastGlob = lazyModule<FastGlob>(async () =>
  typeof __OW_MAIN_LAZY_MODULES__ === 'undefined'
    ? (await import('fast-glob')).default
    : loadFastGlobModule(),
)

/** The paths matching `patterns`, with fast-glob's options, loading fast-glob first. */
export async function globPaths(patterns: string | string[], options: Parameters<FastGlob>[1]) {
  const glob = await loadFastGlob()
  return glob(patterns, options)
}
