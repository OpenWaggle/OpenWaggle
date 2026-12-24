import { lazy, Suspense } from 'react'

/*
 * The page and the Sidebar's figure each load in a chunk of their own: the page when it opens, the
 * figure once the sidebar shows the page's row. The first load holds only these two loaders.
 */

const LoadedPullRequestsPage = lazy(() =>
  import('./components/PullRequestsPage').then((module) => ({ default: module.PullRequestsPage })),
)

const LoadedPullRequestsFigure = lazy(() =>
  import('./components/PullRequestsFigure').then((module) => ({
    default: module.PullRequestsFigure,
  })),
)

/** The Pull requests page's body; it suspends to the page frame's loading state while it loads. */
export function PullRequestsPageBody() {
  return <LoadedPullRequestsPage />
}

/** The figure after the page's name in the Sidebar; nothing until its chunk and its read answer. */
export function PullRequestsSidebarFigure() {
  return (
    <Suspense fallback={null}>
      <LoadedPullRequestsFigure />
    </Suspense>
  )
}
