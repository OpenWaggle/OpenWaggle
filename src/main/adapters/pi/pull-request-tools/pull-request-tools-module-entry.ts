/**
 * The emitted pull request tools' module (pull-request-tools-module-file.ts), in a file of its own
 * beside the main bundle. Nothing of it runs when the file loads; its modules start when
 * `loadPullRequestTools` imports them, after the peers are in place.
 */
import type { PullRequestToolsPeers } from './pull-request-tools-module-file'
import { providePullRequestToolsPeers } from './pull-request-tools-module-peers'

export async function loadPullRequestTools(peers: PullRequestToolsPeers) {
  providePullRequestToolsPeers(peers)
  return import('./pull-request-tools-api')
}
