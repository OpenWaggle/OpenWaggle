import { isObjectValue } from '@shared/utils/object-shape'
import type * as SmolToml from 'smol-toml'
import { platformPath } from '../../platform/platform-services'
import { lazyModule } from '../../utils/lazy-module'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../utils/main-lazy-module-file'
import { TOML_MODULE_FILE_NAME } from '../../utils/main-lazy-module-file-names'

declare const __OW_MAIN_LAZY_MODULES__: boolean | undefined

/** What OpenWaggle reads of `smol-toml`: its parser. */
export type TomlModule = Pick<typeof SmolToml, 'parse'>

function isTomlModule(value: unknown): value is TomlModule {
  return isObjectValue(value) && 'parse' in value && typeof value.parse === 'function'
}

/**
 * Loads the emitted TOML module from beside the main bundle, writing its compile cache entry after
 * the load (main-lazy-module-file.ts), and returns the parser.
 */
export function loadTomlModule(
  file: string = platformPath().join(__dirname, TOML_MODULE_FILE_NAME),
  runtime: MainLazyModuleFileRuntime = NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
) {
  return requireMainLazyModuleFile(file, { name: 'TOML module', is: isTomlModule }, runtime)
}

/**
 * The TOML parser, loaded on the first parse. A built app keeps it in a file of its own beside the
 * main bundle, so no process reads or compiles it at startup (main-lazy-module-file-names.ts); the build sets
 * `__OW_MAIN_LAZY_MODULES__` and so drops the import below, and with it the package, from the main
 * bundle. Anything else that runs this source, such as a test, imports the package. A load that
 * fails rejects and is tried again on the next call.
 */
const loadToml = lazyModule<TomlModule>(async () =>
  typeof __OW_MAIN_LAZY_MODULES__ === 'undefined' ? import('smol-toml') : loadTomlModule(),
)

/** `text` parsed as TOML, loading the parser first; throws `smol-toml`'s error on invalid TOML. */
export async function parseToml(text: string) {
  const { parse } = await loadToml()
  const parsed: unknown = parse(text)
  return parsed
}
