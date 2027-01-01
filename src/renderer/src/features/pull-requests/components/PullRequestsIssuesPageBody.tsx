import { lazy } from 'react'

const LoadedPullRequestsIssuesPage = lazy(() =>
  import('./PullRequestsIssuesPage').then((module) => ({
    default: module.PullRequestsIssuesPage,
  })),
)

/**
 * The Pull requests & Issues page's body, in a chunk of its own that loads when the page opens; it
 * suspends to the page frame's loading state meanwhile. Each tab's body loads in its own chunk
 * when its tab first shows.
 */
export function PullRequestsIssuesPageBody() {
  return <LoadedPullRequestsIssuesPage />
}
