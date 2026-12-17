/**
 * The emitted HTTP server module (http-server-module-file.ts): Effect's Node HTTP server and the
 * listener adapter, in a file of its own beside the main bundle. Nothing of it runs when the file
 * loads. Its modules start when `loadHttpServer` imports them, after the peer packages are in place.
 */
import type { HttpServerModule } from './http-server-module-contract'
import { provideHttpServerPeers } from './http-server-module-peers'

export const loadHttpServer: HttpServerModule['loadHttpServer'] = async (peers) => {
  provideHttpServerPeers(peers)
  return import('./node-http-listener')
}
