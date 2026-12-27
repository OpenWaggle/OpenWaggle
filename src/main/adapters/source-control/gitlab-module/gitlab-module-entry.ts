/**
 * The emitted GitLab module (gitlab-module-file.ts). Nothing of the driver runs when the file
 * loads; its modules start when `loadGitlab` imports them, after the peers are in place.
 */
import type { GitlabPeers } from './gitlab-module-file'
import { provideGitlabPeers } from './gitlab-module-peers'

export async function loadGitlab(peers: GitlabPeers) {
  provideGitlabPeers(peers)
  return import('../gitlab-driver/gitlab-change-request-driver')
}
