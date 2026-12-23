import { type RefObject, useEffect, useState } from 'react'

/**
 * The content width of an element, kept up to date as it resizes. It is 0 until measured, and
 * stays 0 where nothing is laid out, so a caller treats 0 as "unknown".
 */
export function useElementWidth(ref: RefObject<HTMLElement | null>) {
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const element = ref.current
    if (!element || typeof ResizeObserver === 'undefined') return
    let frame = 0
    const observer = new ResizeObserver((entries) => {
      const entry = entries.at(-1)
      if (!entry) return
      const next = Math.round(entry.contentRect.width)
      // Set it on the next frame: a render inside the callback that changes what is observed makes
      // the browser report "ResizeObserver loop completed with undelivered notifications".
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => setWidth(next))
    })
    observer.observe(element)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [ref])
  return width
}
