import { type RefObject, useEffect, useState } from 'react'

const DEFAULT_ROOT_MARGIN = '200px'

/** True once `element` comes near the viewport; immediately true when IntersectionObserver is absent. */
export function useNearViewport(
  element: RefObject<HTMLElement | null>,
  rootMargin = DEFAULT_ROOT_MARGIN,
) {
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    const target = element.current
    if (near || target === null) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        setNear(true)
        observer.disconnect()
      },
      { rootMargin },
    )
    observer.observe(target)
    return () => observer.disconnect()
  }, [element, near, rootMargin])
  return near
}
