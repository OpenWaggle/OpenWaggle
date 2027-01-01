import { useEffect, useMemo, useRef } from 'react'
import type { LocalHunkActionHandlers } from '../lib/hunk-actions-post-render'

/**
 * A handler object whose identity survives every render while `hunkActions` is present, and that
 * forwards each call to the latest handlers. Pierre keeps the post-render callback it was given, so
 * a callback built over a fresh handlers object each render would either churn the view options or,
 * if memoized, run stale click handlers.
 */
export function useForwardedHunkActions(hunkActions: LocalHunkActionHandlers | null) {
  const latest = useRef(hunkActions)
  useEffect(() => {
    latest.current = hunkActions
  }, [hunkActions])
  const present = hunkActions !== null
  const disabledReason = hunkActions?.disabledReason
  return useMemo<LocalHunkActionHandlers | null>(
    () =>
      present
        ? {
            ...(disabledReason === undefined ? {} : { disabledReason }),
            canStageFile: (filePath) => latest.current?.canStageFile(filePath) ?? false,
            canUnstageFile: (filePath) => latest.current?.canUnstageFile(filePath) ?? false,
            canRevertFile: (filePath) => latest.current?.canRevertFile(filePath) ?? false,
            onStageHunk: (filePath, hunkIndex) => latest.current?.onStageHunk(filePath, hunkIndex),
            onUnstageHunk: (filePath, hunkIndex) =>
              latest.current?.onUnstageHunk(filePath, hunkIndex),
            onRevertHunk: (filePath, hunkIndex) =>
              latest.current?.onRevertHunk(filePath, hunkIndex),
          }
        : null,
    [present, disabledReason],
  )
}
