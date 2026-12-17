import { lazyModule } from '../../utils/lazy-module'
import type { HttpServer } from './http-server-module-contract'
import { loadHttpServerModule } from './http-server-module'

declare const __OW_MAIN_LAZY_MODULES__: boolean | undefined

/**
 * Effect's Node HTTP server, for the loopback MCP transport once `openwaggle mcp serve` starts
 * serving over HTTP. A built app keeps it in a file of its own beside the main bundle, so no
 * process reads or compiles it at startup (http-server-module-file.ts); the build sets
 * `__OW_MAIN_LAZY_MODULES__` and so drops the import below, and with it Effect's HTTP modules, from
 * the main bundle. Anything else that runs this source, such as a test, imports the adapter.
 */
export const loadHttpServer = lazyModule<HttpServer>(async () =>
  typeof __OW_MAIN_LAZY_MODULES__ === 'undefined'
    ? import('./node-http-listener')
    : loadHttpServerModule(),
)
