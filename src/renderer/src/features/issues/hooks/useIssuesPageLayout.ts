import { useCallback, useState } from 'react'

/** The widths of the design's three windows (see `usePageLayout` of the Pull requests tab). */
/**
 * A 800 px window with the sidebar at its default 316 px leaves the page 484: the list is 224. The
 * design shows one pane below a 700 px window, so the tight column is for a window of 700 or more.
 */
const TIGHT_MIN_PX = 480
const TIGHT_WINDOW_MIN_PX = 700
const COMPACT_MIN_PX = 600
const BESIDE_MIN_PX = 700
const WIDE_LIST_MIN_PX = 876

function layoutForWidth(width: number | null, windowWidth: number) {
  if (width === null || width <= 0) return 'beside' as const
  if (width < TIGHT_MIN_PX) return 'narrow' as const
  if (width < COMPACT_MIN_PX) {
    return windowWidth < TIGHT_WINDOW_MIN_PX ? ('narrow' as const) : ('tight' as const)
  }
  if (width < BESIDE_MIN_PX) return 'compact' as const
  return width < WIDE_LIST_MIN_PX ? ('beside' as const) : ('wide' as const)
}

/** Measures the Issues page container width so narrow/beside/wide respond cleanly to sidebar width. */
export function useIssuesPageLayout() {
  const [measured, setMeasured] = useState<{ page: number; window: number } | null>(null)

  const ref = useCallback((node: HTMLElement | null) => {
    if (node === null) return undefined
    setMeasured({ page: node.getBoundingClientRect().width, window: window.innerWidth })
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (entry !== undefined) {
        setMeasured({ page: entry.contentRect.width, window: window.innerWidth })
      }
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  return { ref, layout: layoutForWidth(measured?.page ?? null, measured?.window ?? 0) }
}
