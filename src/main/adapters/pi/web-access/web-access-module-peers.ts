import type { WebAccessPeerPackage, WebAccessPeers } from './web-access-module-file'

/**
 * The peer packages of the emitted web access module, held from when the main bundle hands them
 * over (`loadWebAccess`) for the fork's imports of them. The build resolves each of those imports
 * to a stand-in that reads its package here (scripts/vite/main-lazy-modules.ts).
 */
let provided: WebAccessPeers | null = null

export function provideWebAccessPeers(peers: WebAccessPeers) {
  provided = peers
}

/** One peer package's module. Throws before `provideWebAccessPeers`: nothing may import one then. */
export function webAccessPeer(name: WebAccessPeerPackage) {
  if (provided === null) {
    throw new Error(`The web access module imported ${name} before the main bundle handed it over.`)
  }
  return provided[name]
}
