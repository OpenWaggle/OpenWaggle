import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { TooltipController, type TooltipView } from '@/shared/lib/tooltip-controller'
import { placeTooltip } from '@/shared/lib/tooltip-place'
import { cn } from '@/shared/lib/cn'

/** A native page view, which paints over the renderer: Browser preview's viewport. */
const NATIVE_VIEWS = '[data-browser-preview-viewport]'

/** Elements stacked in a column: a list's rows and the Panel rail's icons. */
const STACKED = 'li, [role="treeitem"], [role="option"], [role^="menuitem"], [data-rail-surface]'

/** Raises the tooltip above every open dialog and popover, then puts it beside its element. */
function raiseAndPlace(panel: HTMLElement, { anchor, pointer }: TooltipView) {
  // jsdom has no top layer. The top layer stacks in the order things entered it.
  if (typeof panel.showPopover === 'function') {
    if (panel.matches(':popover-open')) panel.hidePopover()
    panel.showPopover()
  } else panel.style.display = 'block'
  const { left, top } = placeTooltip({
    anchor: anchor.getBoundingClientRect(),
    tooltip: panel.getBoundingClientRect(),
    room: { width: window.innerWidth, height: window.innerHeight },
    pointer,
    stacked: anchor.matches(STACKED),
    avoid: [...document.querySelectorAll(NATIVE_VIEWS)].map((view) => view.getBoundingClientRect()),
  })
  panel.style.left = `${String(left)}px`
  panel.style.top = `${String(top)}px`
}

/** The window's one tooltip. Mounted once, it serves every `title` (`TooltipController`). */
export function TooltipHost() {
  const [view, setView] = useState<TooltipView | null>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => new TooltipController(setView).connect(), [])
  useLayoutEffect(() => {
    if (view !== null && panelRef.current !== null) raiseAndPlace(panelRef.current, view)
  }, [view])

  if (view === null) return null
  const { name, keys, detail } = view.content
  return (
    <div
      ref={panelRef}
      role="tooltip"
      popover="manual"
      data-qa="tooltip"
      className={cn(
        'pointer-events-none fixed inset-auto m-0 max-h-80 w-max max-w-72 overflow-hidden rounded-md border border-tooltip-border bg-tooltip-bg px-2 py-1 text-left text-xs text-text-primary shadow-lg wrap-anywhere',
        name !== null && detail !== null && 'rounded-lg px-3 py-2',
      )}
    >
      {name === null ? null : (
        <div className="flex items-center gap-2 font-medium">
          <span className="min-w-0 whitespace-pre-line">{name}</span>
          {keys.length === 0 ? null : (
            <span className="flex shrink-0 gap-0.5">
              {keys.map((key) => (
                <kbd
                  key={key}
                  className="min-w-4 rounded-sm bg-bg-tertiary px-1 text-center font-sans text-text-secondary"
                >
                  {key}
                </kbd>
              ))}
            </span>
          )}
        </div>
      )}
      {detail === null ? null : (
        <div className={cn(name !== null && 'mt-0.5 text-text-tertiary')}>{detail}</div>
      )}
    </div>
  )
}
