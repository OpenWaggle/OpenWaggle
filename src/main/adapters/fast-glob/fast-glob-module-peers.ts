import type { FastGlobPeerPackage, FastGlobPeers } from './fast-glob-module-file'

/**
 * The peer packages of the emitted fast-glob module, held from when the main bundle hands them over
 * (`loadFastGlobModule`) for the file's imports of them. The build resolves each of those imports to
 * a stand-in that reads its package here (scripts/vite/main-lazy-modules.ts).
 */
let provided: FastGlobPeers | null = null

export function provideFastGlobPeers(peers: FastGlobPeers) {
  provided = peers
}

/** One peer package's module. Throws before `provideFastGlobPeers`: nothing may import one then. */
export function fastGlobPeer(name: FastGlobPeerPackage) {
  if (provided === null) {
    throw new Error(`The fast-glob module imported ${name} before the main bundle handed it over.`)
  }
  return provided[name]
}
