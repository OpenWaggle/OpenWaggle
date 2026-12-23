import type {
  GithubChangeRequestsPeer,
  GithubChangeRequestsPeers,
} from './github-change-requests-module-file'

/**
 * The peers of the emitted GitHub change-request module, held from when the main bundle hands them
 * over (`loadGithubChangeRequests`) for the driver's imports of them. The build resolves each of
 * those imports to a stand-in that reads its module here (scripts/vite/main-lazy-modules.ts).
 */
let provided: GithubChangeRequestsPeers | null = null

export function provideGithubChangeRequestsPeers(peers: GithubChangeRequestsPeers) {
  provided = peers
}

/** One peer's module. Throws before the peers are provided: nothing may import one then. */
export function githubChangeRequestsPeer(name: GithubChangeRequestsPeer) {
  if (provided === null) {
    throw new Error(
      `The GitHub change-request module imported ${name} before the main bundle handed it over.`,
    )
  }
  return provided[name]
}
