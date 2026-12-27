import type { GitlabPeer, GitlabPeers } from './gitlab-module-file'

/**
 * The peers of the emitted GitLab module, held from when the main bundle hands them over
 * (`loadGitlab`) for the driver's imports of them. The build resolves each of those imports to a
 * stand-in that reads its module here (scripts/vite/main-lazy-modules.ts).
 */
let provided: GitlabPeers | null = null

export function provideGitlabPeers(peers: GitlabPeers) {
  provided = peers
}

/** One peer's module. Throws before the peers are provided: nothing may import one then. */
export function gitlabPeer(name: GitlabPeer) {
  if (provided === null) {
    throw new Error(`The GitLab module imported ${name} before the main bundle handed it over.`)
  }
  return provided[name]
}
