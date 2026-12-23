import {
  type FocusEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
} from 'react'
import { useEscapeHotkey } from '@/shared/hooks/useEscapeHotkey'
import { useTopLayerPopover } from '@/shared/hooks/useTopLayerPopover'
import { cn } from '@/shared/lib/cn'

/*
 * A hover card: a non-modal card that a pointer resting on its trigger or keyboard focus on it
 * opens, beside the trigger, and that stays open while the pointer is over either of them.
 *
 * Not a `Popover`. A Popover opens on a press, takes focus into a menu or dialog, and swallows the
 * press that closes it. A hover card takes no focus (Tab walks from the trigger into it, as the
 * DOM orders them), opens and closes on delays so a pointer can cross to it, and lets a press
 * elsewhere act. It reuses the Popover's top-layer positioning (`useTopLayerPopover`), so it is
 * never clipped by the scrolling list its trigger sits in.
 */

/** How long the pointer rests on the trigger before the card opens. */
const OPEN_DELAY_MS = 350
/** How long the card waits for the pointer to come back before it closes. */
const CLOSE_DELAY_MS = 200
const GAP_PX = 4
const VIEWPORT_INSET_PX = 8

function clamped(value: number, size: number, room: number) {
  return Math.max(VIEWPORT_INSET_PX, Math.min(value, room - size - VIEWPORT_INSET_PX))
}

/** Beside the trigger, top edges aligned; on its left when the right has no room. */
function placeBesideTrigger(panel: HTMLElement, trigger: HTMLElement) {
  const anchor = trigger.getBoundingClientRect()
  const bounds = panel.getBoundingClientRect()
  const right = anchor.right + GAP_PX
  const fitsRight = right + bounds.width <= window.innerWidth - VIEWPORT_INSET_PX
  const left = fitsRight ? right : anchor.left - GAP_PX - bounds.width
  panel.style.top = `${String(clamped(anchor.top, bounds.height, window.innerHeight))}px`
  panel.style.left = `${String(clamped(left, bounds.width, window.innerWidth))}px`
}

/** What the trigger button takes: its ref, handlers and the disclosure's ARIA. */
export interface HoverCardTriggerProps {
  readonly ref: RefObject<HTMLButtonElement | null>
  readonly 'aria-expanded': boolean
  readonly 'aria-controls': string | undefined
  readonly onPointerDown: () => void
  readonly onClick: () => void
}

/**
 * The card's open state and the handlers that move it. Every ref lives here, so the handlers the
 * trigger and its container get are the only writers.
 */
function useHoverCard() {
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLSpanElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const timer = useRef<number | null>(null)
  // Opened by a press: leaving with the pointer does not close it.
  const pinned = useRef(false)
  const hovered = useRef(false)
  // A press focuses the trigger before its click; that focus must not open the card.
  const pressed = useRef(false)
  // Focus given back on Escape must not open the card again.
  const returningFocus = useRef(false)

  function clearTimer() {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = null
  }
  function show() {
    clearTimer()
    setOpen(true)
  }
  function hide() {
    clearTimer()
    pinned.current = false
    setOpen(false)
  }
  function later(action: () => void, delayMs: number) {
    clearTimer()
    timer.current = window.setTimeout(action, delayMs)
  }
  function focusInside() {
    return containerRef.current?.contains(document.activeElement) === true
  }
  useEffect(() => clearTimer, [])

  const container = {
    ref: containerRef,
    onPointerEnter: (event: PointerEvent) => {
      if (event.pointerType === 'touch') return
      hovered.current = true
      if (open) clearTimer()
      else later(show, OPEN_DELAY_MS)
    },
    onPointerLeave: () => {
      hovered.current = false
      if (!open) {
        clearTimer()
        return
      }
      if (!pinned.current && !focusInside()) later(hide, CLOSE_DELAY_MS)
    },
    onFocus: (event: FocusEvent) => {
      if (event.target !== triggerRef.current) return
      const quiet = pressed.current || returningFocus.current
      pressed.current = false
      returningFocus.current = false
      if (!quiet) show()
    },
    onBlur: (event: FocusEvent) => {
      const next = event.relatedTarget
      if (next instanceof Node && containerRef.current?.contains(next)) return
      if (!hovered.current) hide()
    },
  }
  const trigger = {
    ref: triggerRef,
    onPointerDown: () => {
      pressed.current = true
    },
    onClick: () => {
      pressed.current = false
      if (open && pinned.current) {
        hide()
        return
      }
      pinned.current = true
      show()
    },
  }
  function closeAndReturnFocus() {
    const returnFocus = focusInside()
    hide()
    if (!returnFocus) return
    returningFocus.current = true
    triggerRef.current?.focus()
  }
  return { open, hide, container, trigger, closeAndReturnFocus }
}

export function HoverCard({
  trigger,
  label,
  children,
  className,
}: {
  /** Renders the trigger, a `Button` spread with these props. */
  readonly trigger: (props: HoverCardTriggerProps) => ReactNode
  /** The card's accessible name. */
  readonly label: string
  /** The card's content, given the card's close for an action that leaves it. */
  readonly children: (close: () => void) => ReactNode
  readonly className?: string
}) {
  const card = useHoverCard()
  const panelId = useId()
  return (
    <span className="relative inline-flex" {...card.container}>
      {trigger({
        ...card.trigger,
        'aria-expanded': card.open,
        'aria-controls': card.open ? panelId : undefined,
      })}
      {card.open ? (
        <HoverCardPanel
          id={panelId}
          label={label}
          containerRef={card.container.ref}
          onClose={card.hide}
          onEscape={card.closeAndReturnFocus}
          className={className}
        >
          {children(card.hide)}
        </HoverCardPanel>
      ) : null}
    </span>
  )
}

function HoverCardPanel({
  id,
  label,
  containerRef,
  onClose,
  onEscape,
  className,
  children,
}: {
  readonly id: string
  readonly label: string
  readonly containerRef: RefObject<HTMLSpanElement | null>
  readonly onClose: () => void
  readonly onEscape: () => void
  readonly className: string | undefined
  readonly children: ReactNode
}) {
  const panelRef = useRef<HTMLDivElement>(null)
  useTopLayerPopover({ enabled: true, containerRef, panelRef, placement: placeBesideTrigger })
  useEscapeHotkey(onEscape)
  // A press elsewhere closes the card and still acts: it opens the row the person pressed.
  const closeOnPressElsewhere = useEffectEvent((event: MouseEvent) => {
    const target = event.target
    if (target instanceof Node && !containerRef.current?.contains(target)) onClose()
  })
  useEffect(() => {
    const listener = (event: MouseEvent) => closeOnPressElsewhere(event)
    document.addEventListener('mousedown', listener)
    return () => document.removeEventListener('mousedown', listener)
  }, [])
  return (
    <div
      ref={panelRef}
      id={id}
      popover="manual"
      role="group"
      aria-label={label}
      data-qa="hover-card"
      // The card sits inside its trigger's row in the DOM: a right-click or a drag that starts in
      // it belongs to the card, not to the row's menu or a Pinned row's drag.
      onContextMenu={(event) => event.stopPropagation()}
      onDragStart={(event) => {
        event.preventDefault()
        event.stopPropagation()
      }}
      className={cn(
        // `no-drag`: a trigger inside a window drag region would make the card one too (Popover).
        'no-drag m-0 w-80 cursor-default rounded-lg border border-border-light bg-bg-secondary p-0 text-left text-text-secondary shadow-lg',
        className,
      )}
    >
      {children}
    </div>
  )
}
