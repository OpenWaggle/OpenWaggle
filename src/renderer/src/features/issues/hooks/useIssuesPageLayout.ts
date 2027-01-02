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

/**
 * The page width the layout judges: a page too narrow for the tight column, in a window under
 * 700 px (the design shows one pane there), counts as a page with room for one pane only. The
 * main window's minimum is 800 px, so this only matters in a narrower window, such as a pop-out.
 */
function usableWidth(page: number) {
  return page < COMPACT_MIN_PX && window.innerWidth < TIGHT_WINDOW_MIN_PX
    ? Math.min(page, TIGHT_MIN_PX - 1)
    : page
}

function layoutForWidth(width: number | null) {
  if (width === null || width <= 0) return 'beside' as const
  if (width < TIGHT_MIN_PX) return 'narrow' as const
  if (width < COMPACT_MIN_PX) return 'tight' as const
  if (width < BESIDE_MIN_PX) return 'compact' as const
  return width < WIDE_LIST_MIN_PX ? ('beside' as const) : ('wide' as const)
}

/** Measures the Issues page container width so narrow/beside/wide respond cleanly to sidebar width. */
export function useIssuesPageLayout() {
  const [width, setWidth] = useState<number | null>(null)

  // The Issues page keeps its own copy of the measurement (a shared module would be one more lazy
  // chunk), written as the observer's callback alone takes the entry.
  const ref = useCallback((node: HTMLElement | null) => {
    if (node === null) return undefined
    const measure = (pageWidth: number) => setWidth(usableWidth(pageWidth))
    measure(node.getBoundingClientRect().width)
    const watcher = new ResizeObserver(([entry]) => {
      if (entry) measure(entry.contentRect.width)
    })
    watcher.observe(node)
    return () => watcher.disconnect()
  }, [])

  return { ref, layout: layoutForWidth(width) }
}
