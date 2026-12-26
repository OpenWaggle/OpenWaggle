import { lazy, Suspense } from 'react'
import type { PullRequestsFigureProps } from './components/PullRequestsFigure'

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

/**
 * The figure after the page's name in the Sidebar, with the page's glyph before it where `glyph`
 * (the More row), and `id` for the row's description; nothing until its chunk and its read answer.
 */
export function PullRequestsSidebarFigure(props: PullRequestsFigureProps) {
  return (
    <Suspense fallback={null}>
      <LoadedPullRequestsFigure {...props} />
    </Suspense>
  )
}
