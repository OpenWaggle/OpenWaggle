import { type UIEvent, useEffect, useRef, useState } from 'react'

const SOURCE_VIEW_OVERSCAN_LINES = 30
const DEFAULT_VIEWPORT_HEIGHT_PX = 600

interface SourceViewport {
  readonly scrollTop: number
  readonly height: number
}

function visibleLineRange(viewport: SourceViewport, lineCount: number, lineHeight: number) {
  const first = Math.min(Math.max(0, lineCount - 1), Math.floor(viewport.scrollTop / lineHeight))
  const visibleCount = Math.ceil(viewport.height / lineHeight)
  const start = Math.max(0, first - SOURCE_VIEW_OVERSCAN_LINES)
  return {
    start,
    end: Math.max(start, Math.min(lineCount, first + visibleCount + SOURCE_VIEW_OVERSCAN_LINES)),
  }
}

function targetScrollTop(targetLine: number | null | undefined, lineHeight: number) {
  return targetLine && targetLine > 1 ? Math.max(0, (targetLine - 1) * lineHeight) : 0
}

export function useSourceViewViewport({
  lineCount,
  lineHeight,
  targetLine,
}: {
  readonly lineCount: number
  readonly lineHeight: number
  readonly targetLine?: number | null
}) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const frameRef = useRef<number | null>(null)
  const [viewport, setViewport] = useState<SourceViewport>(() => ({
    scrollTop: targetScrollTop(targetLine, lineHeight),
    height: DEFAULT_VIEWPORT_HEIGHT_PX,
  }))
  // When targetLine changes on an already-mounted SourceView, align the virtualized range in the
  // same render so highlighting targets the requested line immediately instead of highlighting
  // lines 0..60 first and scrolling afterwards.
  const [appliedTarget, setAppliedTarget] = useState<{
    readonly targetLine: number | null | undefined
    readonly lineHeight: number
  }>({ targetLine, lineHeight })
  if (appliedTarget.targetLine !== targetLine || appliedTarget.lineHeight !== lineHeight) {
    setAppliedTarget({ targetLine, lineHeight })
    if (targetLine) {
      const nextScrollTop = targetScrollTop(targetLine, lineHeight)
      setViewport((current) =>
        current.scrollTop === nextScrollTop ? current : { ...current, scrollTop: nextScrollTop },
      )
    }
  }

  useEffect(() => {
    if (!targetLine || !containerRef.current) return
    containerRef.current.scrollTop = targetScrollTop(targetLine, lineHeight)
  }, [lineHeight, targetLine])

  useEffect(() => {
    const container = containerRef.current
    if (!container || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return
      setViewport((current) => ({ ...current, height: entry.contentRect.height }))
    })
    observer.observe(container)
    return () => observer.disconnect()
  }, [])

  useEffect(
    () => () => {
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current)
    },
    [],
  )

  function updateScroll(event: UIEvent<HTMLDivElement>) {
    const nextScrollTop = event.currentTarget.scrollTop
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current)
    frameRef.current = requestAnimationFrame(() => {
      setViewport((current) => ({ ...current, scrollTop: nextScrollTop }))
      frameRef.current = null
    })
  }

  return {
    containerRef,
    range: visibleLineRange(viewport, lineCount, lineHeight),
    updateScroll,
  }
}
