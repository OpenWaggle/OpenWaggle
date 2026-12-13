/**
 * The emitted web access module (web-access-module-file.ts): the fork and what it bundles, in a
 * file of its own beside the main bundle. Nothing of the fork runs when the file loads. Its modules
 * start when `loadWebAccess` imports it, after the peer packages are in place, and its HTML, PDF
 * and MCP readers start on their first use, as the fork imports them.
 */
import type { WebAccessModule } from './web-access-module-contract'
import { provideWebAccessPeers } from './web-access-module-peers'

export const loadWebAccess: WebAccessModule['loadWebAccess'] = async (peers) => {
  provideWebAccessPeers(peers)
  return import('@openwaggle/web-access')
}
