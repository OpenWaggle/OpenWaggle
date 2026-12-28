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
const OPEN_DELAY_MS = 150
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

/** The card shown now: showing another one closes it (one pinned and one hovered never meet). */
let shownCard: { readonly id: string; readonly hide: () => void } | null = null

/** What opened the card. Only a card the keyboard or a press opened owns Escape. */
type OpenedBy = 'pointer' | 'focus' | 'press'

/** Closes a card from its refs and state setter, which another card's effect may call too. */
function closeCard(card: {
  readonly timer: RefObject<number | null>
  readonly pinned: RefObject<boolean>
  readonly setOpenedBy: (by: OpenedBy | null) => void
}) {
  if (card.timer.current !== null) window.clearTimeout(card.timer.current)
  card.timer.current = null
  card.pinned.current = false
  card.setOpenedBy(null)
}

/**
 * The card's open state and the handlers that move it. Every ref lives here, so the handlers the
 * trigger and its container get are the only writers.
 */
function useHoverCard(initialOpenedBy: OpenedBy | null = null) {
  const [openedBy, setOpenedBy] = useState<OpenedBy | null>(initialOpenedBy)
  const open = openedBy !== null
  // Focus inside the card or on its trigger: Escape is the card's then, however it opened.
  const [focusWithin, setFocusWithin] = useState(false)
  const containerRef = useRef<HTMLSpanElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const timer = useRef<number | null>(null)
  // Opened by a press: leaving with the pointer does not close it.
  const pinned = useRef(initialOpenedBy === 'press')
  const hovered = useRef(false)
  // A press focuses the trigger before its click; that focus must not open the card.
  const pressed = useRef(false)
  // Focus given back on Escape must not open the card again.
  const returningFocus = useRef(false)
  const id = useId()

  function clearTimer() {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = null
  }
  function show(by: OpenedBy) {
    clearTimer()
    setOpenedBy((current) => (current === null || by !== 'pointer' ? by : current))
  }
  function hide() {
    closeCard({ timer, pinned, setOpenedBy })
  }
  function later(action: () => void, delayMs: number) {
    clearTimer()
    timer.current = window.setTimeout(action, delayMs)
  }
  function focusInside() {
    return containerRef.current?.contains(document.activeElement) === true
  }
  useEffect(() => clearTimer, [])
  useEffect(() => {
    if (!open) return
    if (shownCard !== null && shownCard.id !== id) shownCard.hide()
    shownCard = { id, hide: () => closeCard({ timer, pinned, setOpenedBy }) }
    return () => {
      if (shownCard?.id === id) shownCard = null
    }
  }, [open, id])

  const container = {
    ref: containerRef,
    onPointerEnter: (event: PointerEvent) => {
      if (event.pointerType === 'touch') return
      hovered.current = true
      if (open) clearTimer()
      else later(() => show('pointer'), OPEN_DELAY_MS)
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
      setFocusWithin(true)
      if (event.target !== triggerRef.current) return
      const quiet = pressed.current || returningFocus.current
      pressed.current = false
      returningFocus.current = false
      if (!quiet) show('focus')
    },
    onBlur: (event: FocusEvent) => {
      const next = event.relatedTarget
      if (next instanceof Node && containerRef.current?.contains(next)) return
      setFocusWithin(false)
      if (!hovered.current) hide()
    },
  }
  const trigger = {
    ref: triggerRef,
    onPointerDown: () => {
      pressed.current = true
      // The press's own focus comes with its mousedown, in this task. A press that drags off, or
      // lands on a trigger that already has focus, brings none: the flag must not outlive it, or
      // the next keyboard focus would not open the card.
      window.setTimeout(() => {
        pressed.current = false
      }, 0)
    },
    onClick: () => {
      pressed.current = false
      if (open && pinned.current) {
        hide()
        return
      }
      pinned.current = true
      show('press')
    },
  }
  function closeAndReturnFocus() {
    const returnFocus = focusInside()
    hide()
    if (!returnFocus) return
    // Already on the trigger, `focus()` fires no event to clear this; on it, the event comes now.
    returningFocus.current = true
    triggerRef.current?.focus()
    returningFocus.current = false
  }
  return {
    open,
    ownsEscape: (openedBy !== null && openedBy !== 'pointer') || focusWithin,
    hide,
    container,
    trigger,
    closeAndReturnFocus,
  }
}

export function HoverCard({
  trigger,
  label,
  children,
  className,
  initialOpenedBy,
}: {
  /** Renders the trigger, a `Button` spread with these props. */
  readonly trigger: (props: HoverCardTriggerProps) => ReactNode
  /** The card's accessible name. */
  readonly label: string
  /** The card's content, given the card's close for an action that leaves it. */
  readonly children: (close: () => void) => ReactNode
  readonly className?: string
  /** Initial open state when the HoverCard itself was lazy-mounted by a user interaction. */
  readonly initialOpenedBy?: 'pointer' | 'focus' | 'press'
}) {
  const card = useHoverCard(initialOpenedBy ?? null)
  const panelId = useId()
  return (
    // `title=""`: the row around it may have a title, whose tooltip would show over the card.
    <span className="relative inline-flex" title="" {...card.container}>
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
          ownsEscape={card.ownsEscape}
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
  ownsEscape,
  className,
  children,
}: {
  readonly id: string
  readonly label: string
  readonly containerRef: RefObject<HTMLSpanElement | null>
  readonly onClose: () => void
  readonly onEscape: () => void
  /** A card the pointer opened leaves Escape to the Composer and a Run in flight. */
  readonly ownsEscape: boolean
  readonly className: string | undefined
  readonly children: ReactNode
}) {
  const panelRef = useRef<HTMLDivElement>(null)
  useTopLayerPopover({ enabled: true, containerRef, panelRef, placement: placeBesideTrigger })
  useEscapeHotkey(onEscape, { enabled: ownsEscape })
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
