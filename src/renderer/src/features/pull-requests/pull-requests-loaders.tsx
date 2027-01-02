import { lazy, Suspense } from 'react'
import type { PullRequestsFigureProps } from './components/PullRequestsFigure'

/*
 * The first load's side of the Pull requests & Issues page: the Sidebar's figure and the
 * hover/focus intent preloader. Both share one dynamic import of the figure's lazy chunk so the startup
 * `sidebar` bundle gains zero extra preload tables and fires zero IPC at app launch.
 */

const loadPullRequestsFigure = () => import('./components/PullRequestsFigure')

const LoadedPullRequestsFigure = lazy(() =>
  loadPullRequestsFigure().then((module) => ({
    default: module.PullRequestsFigure,
  })),
)

/** Dwell time before hover or keyboard focus on the Pull requests & Issues sidebar entry starts preloading. */
export const PULL_REQUESTS_PREFETCH_INTENT_MS = 100

let prefetchTimer: ReturnType<typeof setTimeout> | null = null

function cancelPullRequestsPrefetch() {
  if (prefetchTimer === null) return
  clearTimeout(prefetchTimer)
  prefetchTimer = null
}

function schedulePullRequestsPrefetch() {
  cancelPullRequestsPrefetch()
  prefetchTimer = setTimeout(() => {
    prefetchTimer = null
    void loadPullRequestsFigure()
      .then((module) => module.prefetchPullRequestsPage())
      .catch(() => undefined)
  }, PULL_REQUESTS_PREFETCH_INTENT_MS)
}

/**
 * Handlers for the Pull requests & Issues sidebar entry: resting the pointer or keyboard focus for
 * 100 ms preloads the lazy page chunks and prefetches the Pull requests tab's initial list queries. Leaving or
 * blurring before 100 ms cancels cleanly with zero Host traffic.
 */
export const pullRequestsPagePrefetchHandlers = {
  onPointerEnter: schedulePullRequestsPrefetch,
  onPointerLeave: cancelPullRequestsPrefetch,
  onFocus: schedulePullRequestsPrefetch,
  onBlur: cancelPullRequestsPrefetch,
} as const

/**
 * The figure after the page's name in the Sidebar (what waits on the person: requests to review
 * and issues assigned), with the page's glyph before it where `glyph`
 * (the More row), and `id` for the row's description; nothing until its chunk and its read answer.
 */
export function PullRequestsSidebarFigure(props: PullRequestsFigureProps) {
  return (
    <Suspense fallback={null}>
      <LoadedPullRequestsFigure {...props} />
    </Suspense>
  )
}
