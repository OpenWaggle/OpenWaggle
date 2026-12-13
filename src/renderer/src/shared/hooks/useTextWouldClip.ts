import { type RefObject, useLayoutEffect, useState } from 'react'
import { rootFontPx } from '@/shared/lib/appearance-preferences-runtime'

/** The width of the widest of `texts` in `box`'s font, measured by a hidden probe inside it. */
export function widestTextWidth(box: HTMLElement, texts: readonly string[], className: string) {
  const probe = document.createElement('span')
  probe.className = className
  probe.style.cssText = 'position:absolute;top:0;left:0;visibility:hidden;white-space:pre'
  box.append(probe)
  let widest = 0
  for (const text of texts) {
    probe.textContent = text
    widest = Math.max(widest, probe.getBoundingClientRect().width)
  }
  probe.remove()
  return widest
}

/**
 * Whether the widest of `texts`, set in `className` on one line, is wider than `boxRef`'s box less
 * `chromeRem` (what the box takes beyond its text, such as a select's arrow). Kept current as the
 * box resizes and as the interface scale changes; unmeasured, with no width yet, it does not clip.
 */
export function useTextWouldClip(
  boxRef: RefObject<HTMLElement | null>,
  texts: readonly string[],
  className: string,
  chromeRem = 0,
) {
  const [clips, setClips] = useState(false)
  // Keyed by content: a new array with the same texts measures nothing new.
  const key = texts.join('\n')
  useLayoutEffect(() => {
    const box = boxRef.current
    if (!box) return
    const lines = key.split('\n')
    const root = document.documentElement
    // The texts' widths change only with the interface's font, which the root's style sets (the
    // interface scale among it): measured once for each, not on every resize of the box.
    let measured: { readonly font: string; readonly widest: number } | null = null
    const measure = () => {
      const font = root.getAttribute('style') ?? ''
      if (measured?.font !== font) {
        measured = { font, widest: widestTextWidth(box, lines, className) }
      }
      const width = box.clientWidth
      setClips(width > 0 && measured.widest > width - chromeRem * rootFontPx())
    }
    measure()
    const resized = new ResizeObserver(measure)
    resized.observe(box)
    // A new interface scale that leaves the box's width as it was still changes the texts'.
    const restyled = new MutationObserver(measure)
    restyled.observe(root, { attributeFilter: ['style'] })
    return () => {
      resized.disconnect()
      restyled.disconnect()
    }
  }, [boxRef, key, className, chromeRem])
  return clips
}
