import path from 'node:path'
import { isObjectValue } from '@shared/utils/object-shape'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../../utils/main-lazy-module-file'
import { PI_PROVIDER_APIS_PEERS } from './pi-provider-apis-main-bundle'
import type { PiProviderApisModule, PiProviderApisPeers } from './pi-provider-apis-module-contract'
import { PI_PROVIDER_APIS_MODULE_FILE_NAME } from './pi-provider-apis-module-file'

function isPiProviderApisModule(value: unknown): value is PiProviderApisModule {
  return (
    isObjectValue(value) &&
    'loadPiProviderApi' in value &&
    typeof value.loadPiProviderApi === 'function'
  )
}

/**
 * The exports of one of Pi's provider API modules (`api`, its path inside pi-ai's dist). In the
 * main build, each `import()` of an API by pi-ai's `.lazy.js` modules resolves to a call of this:
 * it loads the emitted Pi provider APIs module from beside the main bundle, writing its compile
 * cache entry after the load (main-lazy-module-file.ts), hands it the main bundle's modules it
 * imports, and returns what the API module exports.
 */
export function loadPiProviderApi(
  api: string,
  file: string = path.join(__dirname, PI_PROVIDER_APIS_MODULE_FILE_NAME),
  runtime: MainLazyModuleFileRuntime = NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  peers: PiProviderApisPeers = PI_PROVIDER_APIS_PEERS,
) {
  const loaded = requireMainLazyModuleFile(
    file,
    { name: 'Pi provider APIs module', is: isPiProviderApisModule },
    runtime,
  )
  return loaded.loadPiProviderApi(api, peers)
}
