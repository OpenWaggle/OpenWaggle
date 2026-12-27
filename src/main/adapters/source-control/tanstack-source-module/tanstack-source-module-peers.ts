import type { TanstackSourcePeer, TanstackSourcePeers } from './tanstack-source-module-file'

/**
 * The peers of the emitted TanStack Source module, held from when the main bundle hands them over
 * (`loadTanstackSource`) for the driver's imports of them. The build resolves each of those
 * imports to a stand-in that reads its module here (scripts/vite/main-lazy-modules.ts).
 */
let provided: TanstackSourcePeers | null = null

export function provideTanstackSourcePeers(peers: TanstackSourcePeers) {
  provided = peers
}

/** One peer's module. Throws before the peers are provided: nothing may import one then. */
export function tanstackSourcePeer(name: TanstackSourcePeer) {
  if (provided === null) {
    throw new Error(
      `The TanStack Source module imported ${name} before the main bundle handed it over.`,
    )
  }
  return provided[name]
}
