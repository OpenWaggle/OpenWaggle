import { lazy } from 'react'

const LoadedPullRequestsPage = lazy(() =>
  import('./PullRequestsPage').then((module) => ({ default: module.PullRequestsPage })),
)

/**
 * The Pull requests page's body, in a chunk of its own that loads when the page opens; it suspends
 * to the page frame's loading state meanwhile.
 */
export function PullRequestsPageBody() {
  return <LoadedPullRequestsPage />
}
