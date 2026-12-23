/**
 * The emitted GitHub change-request module (github-change-requests-module-file.ts): the GitHub API
 * client and driver, in a file of their own beside the main bundle. Nothing of them runs when the
 * file loads; their modules start when `loadGithubChangeRequests` imports them, after the peers are
 * in place.
 */
import type { GithubChangeRequestsPeers } from './github-change-requests-module-file'
import { provideGithubChangeRequestsPeers } from './github-change-requests-module-peers'

export async function loadGithubChangeRequests(peers: GithubChangeRequestsPeers) {
  provideGithubChangeRequestsPeers(peers)
  return import('./github-change-requests-api')
}
