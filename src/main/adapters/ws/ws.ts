import { isObjectValue } from '@shared/utils/object-shape'
import type * as Ws from 'ws'
import { platformPath } from '../../platform/platform-services'
import { lazyModule } from '../../utils/lazy-module'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../utils/main-lazy-module-file'
import { WS_MODULE_FILE_NAME } from '../../utils/main-lazy-module-file-names'

declare const __OW_MAIN_LAZY_MODULES__: boolean | undefined

/** What the legacy MCP WebSocket client and Effect's Node HTTP server read of `ws`. */
export type WsModule = Pick<typeof Ws, 'WebSocket' | 'WebSocketServer' | 'createWebSocketStream'>

function isWsModule(value: unknown): value is WsModule {
  return (
    isObjectValue(value) &&
    'WebSocket' in value &&
    typeof value.WebSocket === 'function' &&
    'WebSocketServer' in value &&
    typeof value.WebSocketServer === 'function'
  )
}

/**
 * Loads the emitted `ws` module from beside the main bundle, writing its compile cache entry after
 * the load (main-lazy-module-file.ts).
 */
export function loadWsModule(
  file: string = platformPath().join(__dirname, WS_MODULE_FILE_NAME),
  runtime: MainLazyModuleFileRuntime = NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
) {
  return requireMainLazyModuleFile(file, { name: 'ws module', is: isWsModule }, runtime)
}

/**
 * `ws`, loaded on the first legacy MCP WebSocket connection or loopback HTTP server start. A built
 * app keeps it in a file of its own beside the main bundle, so no process reads or compiles it at
 * startup (main-lazy-module-file-names.ts); the build sets `__OW_MAIN_LAZY_MODULES__` and so drops the import
 * below, and with it the package, from the main bundle. Anything else that runs this source, such
 * as a test, imports the package. A load that fails rejects and is tried again on the next call.
 */
export const loadWs = lazyModule<WsModule>(async () =>
  typeof __OW_MAIN_LAZY_MODULES__ === 'undefined' ? import('ws') : loadWsModule(),
)
