import { useCallback, useState } from 'react'

/** The widths of the design's three windows (see `usePageLayout` of the Pull requests tab). */
/** A 800 px window with the sidebar at its default 316 px leaves the page 484: the list is 224. */
const TIGHT_MIN_PX = 480
const COMPACT_MIN_PX = 600
const BESIDE_MIN_PX = 700
const WIDE_LIST_MIN_PX = 876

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

  const ref = useCallback((node: HTMLElement | null) => {
    if (node === null) return undefined
    setWidth(node.getBoundingClientRect().width)
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (entry !== undefined) setWidth(entry.contentRect.width)
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  return { ref, layout: layoutForWidth(width) }
}
