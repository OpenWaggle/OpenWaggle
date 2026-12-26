import { useCallback, useState } from 'react'

/** From this width the list and the detail sit beside each other; narrower, one shows at a time. */
const BESIDE_MIN_PX = 672
/** From this width the list takes its wider column. */
const WIDE_LIST_MIN_PX = 1120

/** One pane at a time, the list beside the detail, or the same with a wider list. */
const LAYOUT = { narrow: 'narrow', beside: 'beside', wide: 'wide' } as const

function layoutFor(width: number | null) {
  // Not measured yet (or a test's DOM, which has no layout): the layout a desktop window has.
  if (width === null || width <= 0) return LAYOUT.beside
  if (width < BESIDE_MIN_PX) return LAYOUT.narrow
  return width < WIDE_LIST_MIN_PX ? LAYOUT.beside : LAYOUT.wide
}

/**
 * The page's own width decides its layout, not the window's: the sidebar and its width take part
 * of the window. Measured when the page mounts, before it paints, and on every resize.
 */
export function usePageLayout() {
  const [width, setWidth] = useState<number | null>(null)

  // A callback ref with a new identity is detached and attached again, so the observer is
  // rebuilt on each render; React calls a stable one once per element (standards: identity an
  // external API needs).
  const measure = useCallback((node: HTMLElement | null) => {
    if (node === null) return undefined
    setWidth(node.getBoundingClientRect().width)
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (entry !== undefined) setWidth(entry.contentRect.width)
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  return { ref: measure, layout: layoutFor(width) }
}
