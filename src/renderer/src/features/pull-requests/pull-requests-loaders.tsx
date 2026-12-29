import { type FocusEvent, lazy, Suspense, useEffect, useRef } from 'react'
import type { PullRequestsFigureProps } from './components/PullRequestsFigure'

/*
 * The first load's side of the Pull requests page: the Sidebar's figure and the hover/focus
 * intent preloader. Both share one dynamic import of the figure's lazy chunk so the startup
 * `sidebar` bundle gains zero extra preload tables and fires zero IPC at app launch.
 */

const loadPullRequestsFigure = () => import('./components/PullRequestsFigure')

const LoadedPullRequestsFigure = lazy(() =>
  loadPullRequestsFigure().then((module) => ({
    default: module.PullRequestsFigure,
  })),
)

/** Dwell time before hover or keyboard focus on the Pull requests sidebar entry starts preloading. */
export const PULL_REQUESTS_PREFETCH_INTENT_MS = 100

/**
 * Handlers for the Pull requests sidebar entry: resting the pointer or keyboard focus for 100 ms
 * preloads the lazy Pull requests page chunks and prefetches the initial list queries. Leaving or
 * blurring before 100 ms cancels cleanly with zero Host traffic.
 */
export function usePullRequestsPagePrefetchIntent() {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current)
    },
    [],
  )

  function cancel() {
    if (timer.current === null) return
    clearTimeout(timer.current)
    timer.current = null
  }

  function schedule() {
    cancel()
    timer.current = setTimeout(() => {
      timer.current = null
      void loadPullRequestsFigure()
        .then((module) => module.prefetchPullRequestsPage())
        .catch(() => undefined)
    }, PULL_REQUESTS_PREFETCH_INTENT_MS)
  }

  return {
    onPointerEnter: schedule,
    onPointerLeave: cancel,
    onFocus: (event: FocusEvent<HTMLElement>) => {
      if (event.target instanceof Node && event.currentTarget.contains(event.target)) schedule()
    },
    onBlur: cancel,
  }
}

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
