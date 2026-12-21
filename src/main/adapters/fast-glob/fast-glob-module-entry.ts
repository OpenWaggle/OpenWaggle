/**
 * The entry the main build emits fast-glob-module.js from (fast-glob-module-file.ts). Nothing of
 * fast-glob runs when the file loads: its modules start when `loadFastGlob` imports them, after the
 * peer packages are in place.
 */
import type { FastGlobPeers } from './fast-glob-module-file'
import { provideFastGlobPeers } from './fast-glob-module-peers'

export async function loadFastGlob(peers: FastGlobPeers) {
  provideFastGlobPeers(peers)
  const { default: glob } = await import('fast-glob')
  return glob
}
