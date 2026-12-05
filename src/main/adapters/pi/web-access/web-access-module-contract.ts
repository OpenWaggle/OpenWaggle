import type { createWebAccessExtension } from '@openwaggle/web-access'
import type { WebAccessPeers } from './web-access-module-file'

/** What the fork gives the application that embeds it (its `openwaggle.d.ts`). */
export interface WebAccessPackage {
  readonly createWebAccessExtension: typeof createWebAccessExtension
}

/** What the emitted web access module exports (web-access-module-entry.ts, web-access-module-file.ts). */
export interface WebAccessModule {
  readonly loadWebAccess: (peers: WebAccessPeers) => Promise<WebAccessPackage>
}
