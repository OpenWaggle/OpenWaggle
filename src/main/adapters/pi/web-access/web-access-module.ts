import { platformPath } from '../../../platform/platform-services'
import * as piAi from '@earendil-works/pi-ai'
import * as piAiCompat from '@earendil-works/pi-ai/compat'
import { isObjectValue } from '@shared/utils/object-shape'
import * as typebox from 'typebox'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../../utils/main-lazy-module-file'
import { undiciModule } from '../../undici/undici'
import { piCodingAgentModule } from '../interactive/pi-coding-agent-module'
import type { WebAccessModule } from './web-access-module-contract'
import { WEB_ACCESS_MODULE_FILE_NAME } from '../../../utils/main-lazy-module-file-names'
import { type WebAccessPeers } from './web-access-module-file'

/**
 * The main bundle's own copies of the packages the emitted file leaves out. undici is the process's
 * (src/main/adapters/undici/undici.ts), read when the fork imports it, which only its Gemini Web
 * reader does, so loading the fork with a Session's extensions does not load undici. That reader
 * falls back to the process's fetch when its import fails and reports nothing; the loader logs a
 * file it cannot load (main-lazy-module-file.ts).
 */
const WEB_ACCESS_PEERS: WebAccessPeers = {
  '@earendil-works/pi-ai': piAi,
  '@earendil-works/pi-ai/compat': piAiCompat,
  '@earendil-works/pi-coding-agent': piCodingAgentModule,
  typebox,
  get undici() {
    return undiciModule()
  },
}

function isWebAccessModule(value: unknown): value is WebAccessModule {
  return (
    isObjectValue(value) && 'loadWebAccess' in value && typeof value.loadWebAccess === 'function'
  )
}

/**
 * Loads the emitted web access module from beside the main bundle, writing its compile cache entry
 * after the load (main-lazy-module-file.ts), and hands it the peer packages.
 */
export async function loadWebAccessModule(
  file: string = platformPath().join(__dirname, WEB_ACCESS_MODULE_FILE_NAME),
  runtime: MainLazyModuleFileRuntime = NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
) {
  const loaded = requireMainLazyModuleFile(
    file,
    { name: 'web access module', is: isWebAccessModule },
    runtime,
  )
  return loaded.loadWebAccess(WEB_ACCESS_PEERS)
}
