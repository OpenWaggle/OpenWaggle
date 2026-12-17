import type { HttpServerPeers } from './http-server-module-file'
import type { serveNodeHttpListener } from './node-http-listener'

/** What the server code reads from the emitted file. */
export interface HttpServer {
  readonly serveNodeHttpListener: typeof serveNodeHttpListener
}

/** What the emitted HTTP server module exports (http-server-module-entry.ts). */
export interface HttpServerModule {
  readonly loadHttpServer: (peers: HttpServerPeers) => Promise<HttpServer>
}
