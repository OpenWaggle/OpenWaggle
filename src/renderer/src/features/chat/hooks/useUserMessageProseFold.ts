import { useLayoutEffect, useRef, useState } from 'react'

// Folded prose clips at `max-h-44` (11rem). Trigger folding only when the full prose is at least
// twice that height (22rem), so expanding always at least doubles what was visible.
const FOLDED_HEIGHT_REM = 11
const FOLD_TRIGGER_MULTIPLIER = 2
const FALLBACK_ROOT_FONT_SIZE_PX = 16

function rootFontSizePx() {
  const parsed = Number.parseFloat(globalThis.getComputedStyle(document.documentElement).fontSize)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : FALLBACK_ROOT_FONT_SIZE_PX
}

function measuredHeightPx(element: HTMLElement, entry?: ResizeObserverEntry) {
  return entry?.borderBoxSize[0]?.blockSize ?? element.offsetHeight
}

/**
 * Measure a user-message prose container and report whether it is tall enough to fold at `max-h-44`.
 * Uses ResizeObserver so the fold adapts across window widths and narrow Session pop-outs.
 */
export function useUserMessageProseFold(enabled = true) {
  const contentRef = useRef<HTMLDivElement>(null)
  const [tallEnough, setTallEnough] = useState(false)

  useLayoutEffect(() => {
    const content = contentRef.current
    if (!enabled || !content) return

    const update = (entry?: ResizeObserverEntry) => {
      const thresholdPx = FOLDED_HEIGHT_REM * FOLD_TRIGGER_MULTIPLIER * rootFontSizePx()
      setTallEnough(measuredHeightPx(content, entry) >= thresholdPx)
    }

    if (typeof ResizeObserver === 'undefined') {
      update()
      return
    }

    const observer = new ResizeObserver((entries) => {
      update(entries.at(-1))
    })
    observer.observe(content)
    return () => observer.disconnect()
  }, [enabled])

  return { contentRef, canFold: enabled && tallEnough }
}
