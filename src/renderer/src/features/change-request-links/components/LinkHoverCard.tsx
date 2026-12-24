import {
  type Dispatch,
  type ReactNode,
  type RefObject,
  type SetStateAction,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { useEscapeHotkey } from '@/shared/hooks/useEscapeHotkey'
import type { TranscriptLinkPeers } from '../model/chunk-peers'

/*
 * The smallest hover card a transcript link needs, on the app's top-layer popover placement. The
 * sidebar's hover card primitive replaces it once it lands in `shared/ui/`: this file is the one
 * place the link preview touches, so the swap stays here.
 */

/** As T3 Code's preview card: long enough that a pointer passing over prose opens nothing. */
const OPEN_DELAY_MS = 350
/** Long enough to cross the gap between the link and its card. */
const CLOSE_DELAY_MS = 120
const CARD_MAX_WIDTH = '20rem'

type Timer = RefObject<ReturnType<typeof setTimeout> | null>

function cancel(timer: Timer) {
  if (timer.current !== null) clearTimeout(timer.current)
}

/** Sets the card open or shut after `delay`, replacing whatever change was waiting. */
function schedule(
  timer: Timer,
  setOpen: Dispatch<SetStateAction<boolean>>,
  next: boolean,
  delay: number,
) {
  cancel(timer)
  timer.current = setTimeout(() => {
    timer.current = null
    setOpen(next)
  }, delay)
}

interface LinkHoverCardInput {
  readonly anchorRef: RefObject<HTMLElement | null>
  /** The pointer or focus reached the link before this card loaded: open if it is still there. */
  readonly openOnMount: boolean
  /** A menu took over the link; the card stays shut. */
  readonly suppressed: boolean
}

/**
 * Opens on hover and on keyboard focus after a short delay, stays open while the pointer is on the
 * link or the card, and closes on a click, on Escape while the link has focus, on blur, or when the
 * pointer leaves both. The card only describes the link (`role="tooltip"`, named by
 * `aria-describedby`), so focus never moves into it.
 */
export function useLinkHoverCard({ anchorRef, openOnMount, suppressed }: LinkHoverCardInput) {
  const [open, setOpen] = useState(false)
  // Escape is the card's only while the link has focus: a card the pointer opened leaves Escape
  // to the Composer and a Run in flight.
  const [focused, setFocused] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const id = useId()

  useEffect(() => {
    const anchor = anchorRef.current
    if (!anchor) return
    const show = () => schedule(timer, setOpen, true, OPEN_DELAY_MS)
    const hideSoon = () => {
      if (document.activeElement !== anchor) schedule(timer, setOpen, false, CLOSE_DELAY_MS)
    }
    const hideNow = () => schedule(timer, setOpen, false, 0)
    const focus = () => {
      setFocused(true)
      show()
    }
    const blur = () => {
      setFocused(false)
      hideNow()
    }
    // Still focused, or still under the pointer, once this card loaded.
    const focusedOnMount = openOnMount && document.activeElement === anchor
    if (focusedOnMount) focus()
    if (openOnMount && !focusedOnMount && anchor.matches(':hover')) show()
    anchor.addEventListener('pointerenter', show)
    anchor.addEventListener('pointerleave', hideSoon)
    anchor.addEventListener('focus', focus)
    anchor.addEventListener('blur', blur)
    // A press opens the request (or its page); the link keeps focus, so the card would stay.
    anchor.addEventListener('click', hideNow)
    return () => {
      anchor.removeEventListener('pointerenter', show)
      anchor.removeEventListener('pointerleave', hideSoon)
      anchor.removeEventListener('focus', focus)
      anchor.removeEventListener('blur', blur)
      anchor.removeEventListener('click', hideNow)
      cancel(timer)
    }
  }, [anchorRef, openOnMount])

  const shown = open && !suppressed
  useEffect(() => {
    const anchor = anchorRef.current
    if (!anchor || !shown) return
    anchor.setAttribute('aria-describedby', id)
    return () => anchor.removeAttribute('aria-describedby')
  }, [anchorRef, id, shown])

  useEscapeHotkey(() => schedule(timer, setOpen, false, 0), { enabled: shown && focused })

  return {
    shown,
    id,
    /** The card keeps itself open while the pointer is on it. */
    keepOpen: () => schedule(timer, setOpen, true, 0),
    closeSoon: () => schedule(timer, setOpen, false, CLOSE_DELAY_MS),
  }
}

export function LinkHoverCard({
  anchorRef,
  card,
  peers,
  children,
}: {
  readonly anchorRef: RefObject<HTMLElement | null>
  readonly card: ReturnType<typeof useLinkHoverCard>
  /** The app's top-layer placement, lent by the transcript. */
  readonly peers: TranscriptLinkPeers
  readonly children: ReactNode
}) {
  const panelRef = useRef<HTMLDivElement>(null)
  peers.useTopLayerPopover({
    enabled: card.shown,
    containerRef: anchorRef,
    panelRef,
    placement: 'top-start',
    maxWidth: CARD_MAX_WIDTH,
  })
  if (!card.shown) return null
  return createPortal(
    <div
      ref={panelRef}
      id={card.id}
      role="tooltip"
      popover="manual"
      onPointerEnter={card.keepOpen}
      onPointerLeave={card.closeSoon}
      className="no-drag m-0 w-80 cursor-default rounded-lg border border-border-light bg-bg-secondary p-3 text-left shadow-lg"
    >
      {children}
    </div>,
    document.body,
  )
}
