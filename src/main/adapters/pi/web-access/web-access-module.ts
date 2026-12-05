import path from 'node:path'
import * as piAi from '@earendil-works/pi-ai'
import * as piAiCompat from '@earendil-works/pi-ai/compat'
import * as piCodingAgent from '@earendil-works/pi-coding-agent'
import { isObjectValue } from '@shared/utils/object-shape'
import * as typebox from 'typebox'
import { createLogger } from '../../../logger'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../../utils/main-lazy-module-file'
import { undiciModule } from '../../undici/undici'
import type { WebAccessModule } from './web-access-module-contract'
import { WEB_ACCESS_MODULE_FILE_NAME, type WebAccessPeers } from './web-access-module-file'

const logger = createLogger('pi/web-access')

/**
 * The main bundle's own copies of the packages the emitted file leaves out. undici is the process's
 * (src/main/adapters/undici/undici.ts), read when the fork imports it, which only its Gemini Web
 * reader does, so loading the fork with a Session's extensions does not load undici. That reader
 * falls back to the process's fetch when its import fails and reports nothing, so a failed load is
 * logged here.
 */
const WEB_ACCESS_PEERS: WebAccessPeers = {
  '@earendil-works/pi-ai': piAi,
  '@earendil-works/pi-ai/compat': piAiCompat,
  '@earendil-works/pi-coding-agent': piCodingAgent,
  typebox,
  get undici() {
    try {
      return undiciModule()
    } catch (error) {
      logger.warn('Could not load undici for web search; Gemini Web reads use the default fetch', {
        error: error instanceof Error ? error.message : String(error),
      })
      throw error
    }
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
  file: string = path.join(__dirname, WEB_ACCESS_MODULE_FILE_NAME),
  runtime: MainLazyModuleFileRuntime = NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
) {
  const loaded = requireMainLazyModuleFile(
    file,
    { name: 'web access module', is: isWebAccessModule },
    runtime,
  )
  return loaded.loadWebAccess(WEB_ACCESS_PEERS)
}
