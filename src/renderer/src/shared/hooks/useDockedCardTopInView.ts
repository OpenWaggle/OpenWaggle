import { type RefObject, useLayoutEffect } from 'react'
import {
  openedAfter,
  openedBefore,
  PINNED_ROW_SELECTOR,
  revealInDock,
  scrollParent,
  showFromTop,
} from '../lib/docked-card-reveal'
import { keyScrolls } from '../lib/scroll-key'
import { DOCKED_CARD_TITLE_ATTRIBUTE } from './useDockedCardFold'

/**
 * Which opened card a small chat's dock shows first where two are open, in a chat narrow but not
 * short: the one above, which asks the user something, such as a request over the opened queue.
 * The dock starts at its end, the queue's, so the card above starts itself
 * (`openedBelow`) and the queue gives way to it (`noneOpenedAbove`).
 */
type StartsWhen = 'always' | 'noneOpenedAbove' | 'openedBelow'

interface DockedCardTopOptions {
  /**
   * What shows first, revealed from its own top: the opened queue's first message. By default the
   * card's title, revealed from the card's top.
   */
  readonly first?: string
  /**
   * When the card starts itself; by default whenever it is open. A card folded to its line does not
   * count as opened: in a short chat opening the queue folds the request, and the queue then starts
   * at its first message. A card starts again once it may, in any small chat: the queue once the
   * opened card above it folds or goes (its first message had stayed under its pinned heading after
   * Hide on the request at 420 x 600 with touch), and a request once the queue below it opens.
   */
  readonly startsWhen?: StartsWhen
}

/** Whether `card` may start itself in `scroller` now (`StartsWhen`). */
function mayStart(card: HTMLElement, scroller: HTMLElement, startsWhen: StartsWhen) {
  if (startsWhen === 'noneOpenedAbove') return !openedBefore(card, scroller)
  if (startsWhen === 'openedBelow') return openedAfter(card, scroller)
  return true
}

/** Whether `target` is a control in `card` that the user moves to, not one of its pinned rows. */
function inCardBody(card: HTMLElement, target: EventTarget | null): target is HTMLElement {
  return (
    target instanceof HTMLElement && card.contains(target) && !target.closest(PINNED_ROW_SELECTOR)
  )
}

/**
 * Starts an opened docked card at its top in a small chat, its title first. The dock is reversed,
 * so its scroll starts at its end: a question taller than the dock showed its last choices under
 * "Waiting for you", and the user read answers before the question; an opened queue hid its first
 * message, the next to send, under its pinned heading. Runs in the next frame, after the card's
 * field has settled its form (a select can turn into a list), and again when the dock changes size:
 * then from the top as far as focus inside the card still shows, so a resize never scrolls away the
 * field being answered.
 *
 * The observer's first delivery reports the size the dock had when observed, so it is not a resize:
 * taken as one, it showed the focused field one frame after the title. Once the user scrolls the
 * dock, by wheel, touch, its scroll bar or a key, a resize leaves it where they put it, until focus
 * moves into the card or the card opens again: a second line typed in the composer resizes the
 * dock, and took the queue back to its first message.
 */
export function useDockedCardTopInView(
  cardRef: RefObject<HTMLElement | null>,
  active: boolean,
  key: string,
  options: DockedCardTopOptions = {},
) {
  const { first, startsWhen = 'always' } = options
  useLayoutEffect(() => {
    const card = cardRef.current
    const scroller = card ? scrollParent(card) : null
    if (!active || !card || !scroller) return
    let firstReveal = true
    let userScrolled = false
    let observedSize: string | null = null
    const reveal = () => {
      if (userScrolled) return
      const start = card.querySelector<HTMLElement>(first ?? `[${DOCKED_CARD_TITLE_ATTRIBUTE}]`)
      const focused = document.activeElement
      // Focus in a pinned row shows wherever the dock is, so it holds nothing: an opened queue's
      // focused toggle, in its line, kept the dock at its end when the dock grew.
      const inCard = !firstReveal && inCardBody(card, focused)
      firstReveal = false
      const target = inCard ? focused : start
      if (!target || !mayStart(card, scroller, startsWhen)) return
      const shown = revealInDock(card, target, first === undefined ? card : target)
      // A first message taller than the room still starts at its top. As a notice came back, the
      // dock shrank from its top and the message, kept in place from the dock's end, went 43px
      // under the room's top at 110% in the smallest pop-out with touch.
      if (!shown && !inCard && first !== undefined) showFromTop(card, target)
    }
    let frame = requestAnimationFrame(reveal)
    const observer = new ResizeObserver((entries) => {
      const box = entries.at(-1)?.contentRect
      const size = `${String(box?.width)}x${String(box?.height)}`
      const resized = observedSize !== null && size !== observedSize
      observedSize = size
      if (!resized) return
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(reveal)
    })
    observer.observe(scroller)
    // A card above that folds or goes, or one below that opens, changes no size the observer sees:
    // the dock is often at its greatest height either way. What the user scrolled to was that card,
    // so start again. A card that starts whenever it is open starts again as one below it opens:
    // the dock, kept at its end, took an opened question's heading and decisions over its top as
    // the queue below it opened at 320 x 568.
    let mayStartNow = mayStart(card, scroller, startsWhen)
    let openedBelowNow = openedAfter(card, scroller)
    const cardsBeside = new MutationObserver(() => {
      const may = mayStart(card, scroller, startsWhen)
      const openedBelow = openedAfter(card, scroller)
      if (may && (!mayStartNow || (openedBelow && !openedBelowNow))) {
        userScrolled = false
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(reveal)
      }
      mayStartNow = may
      openedBelowNow = openedBelow
    })
    cardsBeside.observe(scroller, { childList: true, subtree: true })
    const scrolledByUser = () => {
      userScrolled = true
    }
    const scrolledFromDock = (event: Event) => {
      if (event.target === scroller) scrolledByUser()
    }
    // From a control in the dock, which never has focus itself.
    const scrollKey = (event: KeyboardEvent) => {
      if (keyScrolls(event)) scrolledByUser()
    }
    const focusMoved = (event: FocusEvent) => {
      if (inCardBody(card, event.target)) userScrolled = false
    }
    scroller.addEventListener('wheel', scrolledByUser, { passive: true })
    scroller.addEventListener('touchmove', scrolledByUser, { passive: true })
    // On the dock itself: its scroll bar.
    scroller.addEventListener('pointerdown', scrolledFromDock)
    scroller.addEventListener('keydown', scrollKey)
    card.addEventListener('focusin', focusMoved)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      cardsBeside.disconnect()
      scroller.removeEventListener('wheel', scrolledByUser)
      scroller.removeEventListener('touchmove', scrolledByUser)
      scroller.removeEventListener('pointerdown', scrolledFromDock)
      scroller.removeEventListener('keydown', scrollKey)
      card.removeEventListener('focusin', focusMoved)
    }
  }, [cardRef, active, key, first, startsWhen])
}
