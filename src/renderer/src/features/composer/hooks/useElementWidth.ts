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
    const observer = new ResizeObserver((entries) => {
      const entry = entries.at(-1)
      if (entry) setWidth(Math.round(entry.contentRect.width))
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
  return width
}
