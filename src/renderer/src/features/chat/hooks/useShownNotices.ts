import { type FocusEvent, type PointerEvent, useEffect, useRef, useState } from 'react'
import { useChatSurfaceSize } from '@/shared/hooks/useChatSurfaceSize'
import type { VisibleNotification } from '../components/AgentNotificationCard'

const MAX_VISIBLE_NOTIFICATIONS = 3

/** The notice the user brought to the front with "N more behind", and the notices there were then. */
interface FrontChoice {
  readonly id: string
  readonly knownIds: ReadonlySet<string>
}

/**
 * The front notice held while keyboard focus is in its card or a pointer is down on it, and why:
 * a notice that arrived then replaced the card, and focus fell to the page or the press landed on
 * the new card's Dismiss. The front changes when both end.
 */
interface FrontHold {
  readonly id: string
  readonly focus: boolean
  readonly press: boolean
}

/**
 * What a press on a notice leaves until it ends: listeners for its release on the document, then a
 * timer that runs `end` after the click. `stop` removes them, for a new press or an unmount.
 */
function pressEnds() {
  let done: AbortController | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  const stop = () => {
    done?.abort()
    clearTimeout(timer)
  }
  const start = (document: Document, end: () => void) => {
    stop()
    const pressed = new AbortController()
    done = pressed
    // After the click that ends the press, so it lands on the card it began on.
    const release = () => {
      pressed.abort()
      timer = setTimeout(end)
    }
    const options = { capture: true, signal: pressed.signal }
    document.addEventListener('pointerup', release, options)
    document.addEventListener('pointercancel', release, options)
  }
  return { start, stop }
}

/**
 * The front notice of a small chat. Until the user picks one it is the stack's first, the most
 * severe and then the newest. A notice that arrives after the user picked one comes to the front
 * itself, the newest such first: it is not left behind the one the user was reading, seen only as
 * a count.
 */
function frontNoticeId(notifications: readonly VisibleNotification[], choice: FrontChoice | null) {
  if (choice === null) return null
  let newestArrival: VisibleNotification | null = null
  for (const notification of notifications) {
    if (choice.knownIds.has(notification.id)) continue
    if (newestArrival === null || notification.timestamp > newestArrival.timestamp) {
      newestArrival = notification
    }
  }
  return newestArrival?.id ?? choice.id
}

/**
 * Which notices show, and how many wait behind them. A small chat shows one notice, its message
 * clamped, so the stack stays clear of the transcript (`docs/specs/session-pop-out.md`, "The chat
 * surface at small sizes"). It never opens into all of them: "N more behind" brings the next one to
 * the front instead (a mouse over the stack opened all four).
 *
 * The button is part of the front notice's card, so a press mounts a new one. `nextButtonRef` moves
 * focus to it when the old one had focus, so a keyboard user steps through the notices with Enter.
 */
export function useShownNotices(notifications: readonly VisibleNotification[], expanded: boolean) {
  const { narrow, short } = useChatSurfaceSize()
  const small = narrow || short
  const [choice, setChoice] = useState<FrontChoice | null>(null)
  const [hold, setHold] = useState<FrontHold | null>(null)
  const refocusNext = useRef(false)
  const [presses] = useState(pressEnds)
  useEffect(() => presses.stop, [presses])
  const held = small && hold !== null && notifications.some(({ id }) => id === hold.id)
  const frontId = held ? hold.id : frontNoticeId(notifications, choice)
  const frontIndex = Math.max(
    0,
    notifications.findIndex((notification) => notification.id === frontId),
  )
  const opened = expanded && !small
  const visible = small
    ? notifications.slice(frontIndex, frontIndex + 1)
    : notifications.slice(0, opened ? notifications.length : MAX_VISIBLE_NOTIFICATIONS)
  const overflowCount = small
    ? Math.max(0, notifications.length - 1)
    : Math.max(0, notifications.length - MAX_VISIBLE_NOTIFICATIONS)
  const showNext = (button: HTMLElement) => {
    refocusNext.current = button.ownerDocument.activeElement === button
    const next = notifications[(frontIndex + 1) % notifications.length]
    setChoice(
      next
        ? { id: next.id, knownIds: new Set(notifications.map((notification) => notification.id)) }
        : null,
    )
    // The user's own step moves what is held.
    if (next) setHold((current) => current && { ...current, id: next.id })
  }
  const holdBy = (source: 'focus' | 'press', on: boolean) => {
    const shownId = notifications[frontIndex]?.id
    setHold((current) => {
      // A notice dismissed while held may leave no blur behind it: the hold starts again on the
      // notice shown, without the reasons it had.
      const gone = !notifications.some((notification) => notification.id === current?.id)
      const id = gone ? shownId : current?.id
      const was = gone ? null : current
      const why = { focus: was?.focus ?? false, press: was?.press ?? false, [source]: on }
      return id !== undefined && (why.focus || why.press) ? { id, ...why } : null
    })
  }
  const holdFront = {
    onFocus: (event: FocusEvent<HTMLElement>) => {
      if (event.target.matches(':focus-visible')) holdBy('focus', true)
    },
    onBlur: (event: FocusEvent<HTMLElement>) => {
      if (!event.currentTarget.contains(event.relatedTarget)) holdBy('focus', false)
    },
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      holdBy('press', true)
      presses.start(event.currentTarget.ownerDocument, () => holdBy('press', false))
    },
  }
  const nextButtonRef = (button: HTMLButtonElement | null) => {
    if (button === null || !refocusNext.current) return
    refocusNext.current = false
    button.focus()
  }
  return { small, opened, visible, overflowCount, showNext, nextButtonRef, holdFront }
}
