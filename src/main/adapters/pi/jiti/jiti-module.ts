import { platformPath } from '../../../platform/platform-services'
import { isObjectValue } from '@shared/utils/object-shape'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../../utils/main-lazy-module-file'
import { JITI_MODULE_FILE_NAME } from '../../../utils/main-lazy-module-file-names'

/**
 * jiti's `createJiti`, as Pi's extension loader calls it: an extension file's importer and jiti's
 * options in, a jiti instance out. jiti's own types are not the app's to import (it comes with Pi).
 */
type CreateJiti = (id: string, options?: object) => unknown

interface JitiModule {
  readonly createJiti: CreateJiti
}

function isJitiModule(value: unknown): value is JitiModule {
  return isObjectValue(value) && 'createJiti' in value && typeof value.createJiti === 'function'
}

/**
 * Loads the emitted jiti module from beside the main bundle, writing its compile cache entry after
 * the load (main-lazy-module-file.ts), and returns its `createJiti`.
 */
export function loadJitiModule(
  file: string = platformPath().join(__dirname, JITI_MODULE_FILE_NAME),
  runtime: MainLazyModuleFileRuntime = NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
) {
  return requireMainLazyModuleFile(file, { name: 'jiti module', is: isJitiModule }, runtime)
    .createJiti
}
