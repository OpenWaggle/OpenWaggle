import type { PullRequestToolsPeer, PullRequestToolsPeers } from './pull-request-tools-module-file'

/**
 * The peers of the emitted pull request tools' module, held from when the main bundle hands them
 * over (`loadPullRequestTools`) for the tools' imports of them. The build resolves each of those
 * imports to a stand-in that reads its module here (scripts/vite/main-lazy-modules.ts).
 */
let provided: PullRequestToolsPeers | null = null

export function providePullRequestToolsPeers(peers: PullRequestToolsPeers) {
  provided = peers
}

/** One peer's module. Throws before the peers are provided: nothing may import one then. */
export function pullRequestToolsPeer(name: PullRequestToolsPeer) {
  if (provided === null) {
    throw new Error(
      `The pull request tools' module imported ${name} before the main bundle handed it over.`,
    )
  }
  return provided[name]
}
