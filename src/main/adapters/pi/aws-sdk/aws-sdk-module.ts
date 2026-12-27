import { platformPath } from '../../../platform/platform-services'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../../utils/main-lazy-module-file'
import { providerSdkModuleShape } from '../provider-sdk-module'
import { AWS_SDK_MODULE_FILE_NAME } from '../../../utils/main-lazy-module-file-names'
import { AWS_SDK_MODULE_IMPORTS } from './aws-sdk-module-file'

const isAwsSdkModule = providerSdkModuleShape(AWS_SDK_MODULE_IMPORTS)

/**
 * Loads the emitted AWS SDK module from beside the main bundle, writing its compile cache entry
 * after the load (main-lazy-module-file.ts), and returns what Pi imports from the AWS SDK.
 */
export function loadAwsSdkModule(
  file: string = platformPath().join(__dirname, AWS_SDK_MODULE_FILE_NAME),
  runtime: MainLazyModuleFileRuntime = NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
) {
  return requireMainLazyModuleFile(file, { name: 'AWS SDK module', is: isAwsSdkModule }, runtime)
}
