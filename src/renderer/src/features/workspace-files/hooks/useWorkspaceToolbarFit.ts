import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import {
  fitToolbar,
  sameToolbarFit,
  type ToolbarFit,
  type ToolbarFitInput,
} from '../lib/workspace-toolbar-fit'

type FitPlan = Pick<ToolbarFitInput, 'fixed' | 'movable' | 'status'>

function pixels(value: string) {
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function naturalWidths(bar: HTMLElement) {
  const widths = new Map<string, number>()
  for (const element of bar.querySelectorAll<HTMLElement>('[data-fit]')) {
    const key = element.dataset.fit
    if (key) widths.set(key, element.getBoundingClientRect().width)
  }
  return widths
}

/**
 * Decides what the editor toolbar shows in the room it has. A part the row shows is measured
 * where it is; a part that does not fit is drawn once, out of sight (`measureRef`), at its natural
 * width. So a part that moved out comes back as soon as it fits, and a scale change or a longer
 * label is measured as it happens. Until a measurement exists the row shows everything.
 */
export function useWorkspaceToolbarFit(plan: FitPlan) {
  const barRef = useRef<HTMLDivElement>(null)
  const controlsRef = useRef<HTMLDivElement>(null)
  const measureRef = useRef<HTMLDivElement>(null)
  const [fit, setFit] = useState<ToolbarFit | null>(null)

  const measure = useEffectEvent(() => {
    const bar = barRef.current
    const measured = measureRef.current
    if (!bar || !measured) return
    const style = getComputedStyle(bar)
    const next = fitToolbar({
      ...plan,
      widths: naturalWidths(bar),
      available: bar.clientWidth - pixels(style.paddingLeft) - pixels(style.paddingRight),
      controlGap: controlsRef.current ? pixels(getComputedStyle(controlsRef.current).columnGap) : 0,
      statusGap: pixels(style.columnGap),
    })
    setFit((current) => (sameToolbarFit(current, next) ? current : next))
  })

  useLayoutEffect(() => {
    measure()
  })

  useEffect(() => {
    const observer = new ResizeObserver(() => measure())
    if (barRef.current) observer.observe(barRef.current)
    if (measureRef.current) observer.observe(measureRef.current)
    return () => observer.disconnect()
  }, [])

  return { fit, barRef, controlsRef, measureRef }
}
