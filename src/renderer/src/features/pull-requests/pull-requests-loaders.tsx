import { lazy, Suspense } from 'react'

/*
 * The first load's side of the Pull requests page: the Sidebar's figure, which loads in a chunk of
 * its own once the sidebar shows the page's row. The page itself loads with the Sidebar pages'
 * chunk, through `components` (`PullRequestsPageBody`), so the first load holds only this loader.
 */

const LoadedPullRequestsFigure = lazy(() =>
  import('./components/PullRequestsFigure').then((module) => ({
    default: module.PullRequestsFigure,
  })),
)

/** The figure after the page's name in the Sidebar; nothing until its chunk and its read answer. */
export function PullRequestsSidebarFigure() {
  return (
    <Suspense fallback={null}>
      <LoadedPullRequestsFigure />
    </Suspense>
  )
}
