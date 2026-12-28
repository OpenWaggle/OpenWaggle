import { platformPath } from '../../../platform/platform-services'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../../utils/main-lazy-module-file'
import { providerSdkModuleShape } from '../provider-sdk-module'
import { OPENAI_MODULE_FILE_NAME } from '../../../utils/main-lazy-module-file-names'
import { OPENAI_SDK_IMPORTS } from './openai-module-file'

const isOpenAiModule = providerSdkModuleShape(OPENAI_SDK_IMPORTS)

/**
 * Loads the emitted OpenAI SDK module from beside the main bundle, writing its compile cache entry
 * after the load (main-lazy-module-file.ts), and returns the classes Pi imports.
 */
export function loadOpenAiModule(
  file: string = platformPath().join(__dirname, OPENAI_MODULE_FILE_NAME),
  runtime: MainLazyModuleFileRuntime = NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
) {
  return requireMainLazyModuleFile(file, { name: 'OpenAI SDK module', is: isOpenAiModule }, runtime)
}
