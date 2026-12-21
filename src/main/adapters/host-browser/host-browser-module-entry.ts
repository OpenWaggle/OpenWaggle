/**
 * The emitted Session Host browser module (host-browser-module-file.ts): the headless browser, its
 * download and `openwaggle browser setup`, in a file of its own beside the main bundle. Nothing of
 * it runs when the file loads. Its modules start when `loadHostBrowser` imports them, after the
 * peers are in place.
 */
import type { HostBrowserPeers } from './host-browser-module-file'
import { provideHostBrowserPeers } from './host-browser-module-peers'

export async function loadHostBrowser(peers: HostBrowserPeers) {
  provideHostBrowserPeers(peers)
  return import('./host-browser-api')
}
