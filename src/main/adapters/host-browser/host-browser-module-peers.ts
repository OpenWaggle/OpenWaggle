import type { HostBrowserPeer, HostBrowserPeers } from './host-browser-module-file'

/**
 * The peers of the emitted Session Host browser module, held from when the main bundle hands them
 * over (`loadHostBrowser`) for the module's imports of them. The build resolves each of those
 * imports to a stand-in that reads its module here (scripts/vite/main-lazy-modules.ts).
 */
let provided: HostBrowserPeers | null = null

export function provideHostBrowserPeers(peers: HostBrowserPeers) {
  provided = peers
}

/** One peer's module. Throws before `provideHostBrowserPeers`: nothing may import one then. */
export function hostBrowserPeer(name: HostBrowserPeer) {
  if (provided === null) {
    throw new Error(
      `The Session Host browser module imported ${name} before the main bundle handed it over.`,
    )
  }
  return provided[name]
}
