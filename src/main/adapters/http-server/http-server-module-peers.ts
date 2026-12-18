import type { HttpServerPeerPackage, HttpServerPeers } from './http-server-module-file'

/**
 * The peer packages of the emitted HTTP server module, held from when the main bundle hands them
 * over (`loadHttpServerModule`) for the file's imports of them. The build resolves each of those
 * imports to a stand-in that reads its package here (scripts/vite/main-lazy-modules.ts).
 */
let provided: HttpServerPeers | null = null

export function provideHttpServerPeers(peers: HttpServerPeers) {
  provided = peers
}

/** One peer package's module. Throws before `provideHttpServerPeers`: nothing may import one then. */
export function httpServerPeer(name: HttpServerPeerPackage) {
  if (provided === null) {
    throw new Error(
      `The HTTP server module imported ${name} before the main bundle handed it over.`,
    )
  }
  return provided[name]
}
