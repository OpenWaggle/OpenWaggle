import { isObjectValue } from '@shared/utils/object-shape'
import * as ws from 'ws'
import { platformPath } from '../../platform/platform-services'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../utils/main-lazy-module-file'
import type { HttpServerModule } from './http-server-module-contract'
import { HTTP_SERVER_MODULE_FILE_NAME, type HttpServerPeers } from './http-server-module-file'

/** The main bundle's own copy of the packages the emitted file leaves out. */
const HTTP_SERVER_PEERS: HttpServerPeers = { ws }

function isHttpServerModule(value: unknown): value is HttpServerModule {
  return (
    isObjectValue(value) && 'loadHttpServer' in value && typeof value.loadHttpServer === 'function'
  )
}

/**
 * Loads the emitted HTTP server module from beside the main bundle, writing its compile cache entry
 * after the load (main-lazy-module-file.ts), and hands it the peer packages.
 */
export async function loadHttpServerModule(
  file: string = platformPath().join(__dirname, HTTP_SERVER_MODULE_FILE_NAME),
  runtime: MainLazyModuleFileRuntime = NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
) {
  const loaded = requireMainLazyModuleFile(
    file,
    { name: 'HTTP server module', is: isHttpServerModule },
    runtime,
  )
  return loaded.loadHttpServer(HTTP_SERVER_PEERS)
}
