import path from 'node:path'
import { HTTP_SERVER_MODULE_FILE_NAME } from '../../src/main/utils/main-lazy-module-file-names'
import { HTTP_SERVER_PEER_PACKAGES } from '../../src/main/adapters/http-server/http-server-module-file'
import type { MainLazyModule } from './main-lazy-modules'

/**
 * Effect's Node HTTP server (src/main/adapters/http-server/http-server-module-file.ts), which only
 * `openwaggle mcp serve` uses, for its loopback HTTP transport. The file bundles the Effect modules
 * it reaches; `ws` is loaded from `ws-module.js` and handed over as a peer.
 */
export const HTTP_SERVER_LAZY_MODULE: MainLazyModule = {
  entry: path.resolve('src/main/adapters/http-server/http-server-module-entry.ts'),
  fileName: HTTP_SERVER_MODULE_FILE_NAME,
  // Only Node built-ins, which Effect's Node modules require where they use them.
  external: [],
  peers: {
    packages: HTTP_SERVER_PEER_PACKAGES,
    slot: path.resolve('src/main/adapters/http-server/http-server-module-peers.ts'),
    slotExport: 'httpServerPeer',
  },
  owns: [],
  // Effect's HTTP server modules: one import of them from the main bundle's own source would put
  // Effect's whole server stack back into what every process reads at startup.
  ownsFiles: {
    package: 'effect',
    files: [
      'dist/http/HttpEffect.js',
      'dist/http/HttpMiddleware.js',
      'dist/http/HttpServer.js',
      'dist/http/HttpServerError.js',
      'dist/http/HttpServerRequest.js',
      'dist/http/HttpServerResponse.js',
      'dist/http/Multipart.js',
      'dist/http/internal/mimeTypes.js',
    ],
  },
}
