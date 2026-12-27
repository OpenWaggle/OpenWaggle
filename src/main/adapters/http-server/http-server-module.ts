import { isObjectValue } from '@shared/utils/object-shape'
import { platformPath } from '../../platform/platform-services'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../utils/main-lazy-module-file'
import { loadWs } from '../ws/ws'
import type { HttpServerModule } from './http-server-module-contract'
import { HTTP_SERVER_MODULE_FILE_NAME } from '../../utils/main-lazy-module-file-names'

function isHttpServerModule(value: unknown): value is HttpServerModule {
  return (
    isObjectValue(value) && 'loadHttpServer' in value && typeof value.loadHttpServer === 'function'
  )
}

/**
 * Loads the emitted HTTP server module from beside the main bundle, writing its compile cache entry
 * after the load (main-lazy-module-file.ts), and hands it the lazily loaded `ws` peer package.
 */
export async function loadHttpServerModule(
  file: string = platformPath().join(__dirname, HTTP_SERVER_MODULE_FILE_NAME),
  runtime: MainLazyModuleFileRuntime = NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
) {
  const ws = await loadWs()
  const loaded = requireMainLazyModuleFile(
    file,
    { name: 'HTTP server module', is: isHttpServerModule },
    runtime,
  )
  return loaded.loadHttpServer({ ws })
}
