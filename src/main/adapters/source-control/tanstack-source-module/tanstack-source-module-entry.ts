/**
 * The emitted TanStack Source module (tanstack-source-module-file.ts). Nothing of the driver runs
 * when the file loads; its modules start when `loadTanstackSource` imports them, after the peers
 * are in place.
 */
import type { TanstackSourcePeers } from './tanstack-source-module-file'
import { provideTanstackSourcePeers } from './tanstack-source-module-peers'

export async function loadTanstackSource(peers: TanstackSourcePeers) {
  provideTanstackSourcePeers(peers)
  return import('../tanstack-source-driver/tanstack-source-change-requests')
}
