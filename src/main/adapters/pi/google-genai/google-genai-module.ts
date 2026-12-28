import { platformPath } from '../../../platform/platform-services'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../../utils/main-lazy-module-file'
import { providerSdkModuleShape } from '../provider-sdk-module'
import { GOOGLE_GENAI_MODULE_FILE_NAME } from '../../../utils/main-lazy-module-file-names'
import { GOOGLE_GENAI_SDK_IMPORTS } from './google-genai-module-file'

const isGoogleGenAiModule = providerSdkModuleShape(GOOGLE_GENAI_SDK_IMPORTS)

/**
 * Loads the emitted Google GenAI SDK module from beside the main bundle, writing its compile cache
 * entry after the load (main-lazy-module-file.ts), and returns the class and enums Pi imports.
 */
export function loadGoogleGenAiModule(
  file: string = platformPath().join(__dirname, GOOGLE_GENAI_MODULE_FILE_NAME),
  runtime: MainLazyModuleFileRuntime = NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
) {
  return requireMainLazyModuleFile(
    file,
    { name: 'Google GenAI SDK module', is: isGoogleGenAiModule },
    runtime,
  )
}
