import { useCallback, useState } from 'react'

/**
 * From this page width the list and the detail sit beside each other in the tightest column, 224
 * px: a 800 px window with the sidebar at its default 316 px leaves the page 484. The design shows
 * one pane below a 700 px window, so the tight column is for a window of 700 or more.
 */
const TIGHT_MIN_PX = 480
const TIGHT_WINDOW_MIN_PX = 700
/** From this width the list takes the design's medium-window column, 288 px. */
const COMPACT_MIN_PX = 600
/** From this width the list takes the wider column of the design's medium window. */
const BESIDE_MIN_PX = 700
/** From this width the list takes its widest column. */
const WIDE_LIST_MIN_PX = 876

/**
 * One pane at a time, or the list beside the detail with a column of 288, 340 or 384 px. The
 * three widths are the design's (C2's medium, large and extra large windows), which it sets by the
 * window's width with its own sidebar shown: each threshold here is that window width less that
 * sidebar, as the page's own width is what the app can measure.
 */
const LAYOUT = {
  narrow: 'narrow',
  tight: 'tight',
  compact: 'compact',
  beside: 'beside',
  wide: 'wide',
} as const

function layoutFor(width: number | null, windowWidth: number) {
  // Not measured yet (or a test's DOM, which has no layout): the layout a desktop window has.
  if (width === null || width <= 0) return LAYOUT.beside
  if (width < TIGHT_MIN_PX) return LAYOUT.narrow
  if (width < COMPACT_MIN_PX) {
    return windowWidth < TIGHT_WINDOW_MIN_PX ? LAYOUT.narrow : LAYOUT.tight
  }
  if (width < BESIDE_MIN_PX) return LAYOUT.compact
  return width < WIDE_LIST_MIN_PX ? LAYOUT.beside : LAYOUT.wide
}

/**
 * The page's own width decides its layout, not the window's: the sidebar and its width take part
 * of the window. Measured when the page mounts, before it paints, and on every resize.
 */
export function usePageLayout() {
  const [measured, setMeasured] = useState<{ page: number; window: number } | null>(null)

  // A callback ref with a new identity is detached and attached again, so the observer is
  // rebuilt on each render; React calls a stable one once per element (standards: identity an
  // external API needs).
  const measure = useCallback((node: HTMLElement | null) => {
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

  return { ref: measure, layout: layoutFor(measured?.page ?? null, measured?.window ?? 0) }
}
