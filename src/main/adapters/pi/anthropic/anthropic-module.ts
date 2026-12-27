import { platformPath } from '../../../platform/platform-services'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../../utils/main-lazy-module-file'
import { providerSdkModuleShape } from '../provider-sdk-module'
import { ANTHROPIC_MODULE_FILE_NAME } from '../../../utils/main-lazy-module-file-names'
import { ANTHROPIC_SDK_IMPORTS } from './anthropic-module-file'

const isAnthropicModule = providerSdkModuleShape(ANTHROPIC_SDK_IMPORTS)

/**
 * Loads the emitted Anthropic SDK module from beside the main bundle, writing its compile cache
 * entry after the load (main-lazy-module-file.ts), and returns the class Pi imports.
 */
export function loadAnthropicModule(
  file: string = platformPath().join(__dirname, ANTHROPIC_MODULE_FILE_NAME),
  runtime: MainLazyModuleFileRuntime = NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
) {
  return requireMainLazyModuleFile(
    file,
    { name: 'Anthropic SDK module', is: isAnthropicModule },
    runtime,
  )
}
