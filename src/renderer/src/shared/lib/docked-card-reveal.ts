/** A docked card's row of decisions (`DockedCardActions`), pinned at the dock's bottom in a small chat. */
export const DOCKED_ACTIONS_ATTRIBUTE = 'data-docked-actions'

/** A docked card's heading (`DockedCardHeader`), pinned at the dock's top in a small chat. */
export const DOCKED_HEADER_ATTRIBUTE = 'data-docked-header'

/** The nearest ancestor that scrolls vertically: the dock, in a small chat. */
export function scrollParent(element: HTMLElement) {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) return parent
  }
  return null
}

/** The shell of a card folded to its line, such as the queue's (`ComposerDock`). */
export const DOCKED_FOLDED_ATTRIBUTE = 'data-docked-folded'

/**
 * A card folded to its line: the line itself, a folded request's or question's section around it
 * (`FoldedRequestLine`), which is a block of its own, or the folded queue's shell.
 */
const FOLDED_CARD_SELECTOR = `[data-docked-card="collapsed"], [data-request-folded], [${DOCKED_FOLDED_ATTRIBUTE}]`

/**
 * What an opened docked card has: its heading, its decisions, the opened queue's line, or the card
 * part mark of a card with neither, as an extension's interaction card (`AgentInteractionCard`, in
 * `AgentCustomInteractionComposerFallback`). What else the dock holds has none: an extension's
 * status widget, the queue's unavailable notice, an announcer.
 */
const OPENED_CARD_PART_SELECTOR = `[${DOCKED_HEADER_ATTRIBUTE}], [${DOCKED_ACTIONS_ATTRIBUTE}], [data-docked-card="line"], [data-docked-card-part]`

/** Whether `element` is an opened card in the dock: a `contents` wrapper by its children. */
function opensInDock(element: Element): boolean {
  // A card folded to its line is not one to show first (opening a card folds the others).
  if (element.matches(FOLDED_CARD_SELECTOR)) return false
  const style = getComputedStyle(element)
  if (style.display === 'contents') return [...element.children].some(opensInDock)
  // An announcer is a 1px absolute box (`sr-only`), not a card.
  if (style.position === 'absolute' || style.position === 'fixed') return false
  // A status widget above the queue kept an opened queue from starting at its first message.
  const isCard =
    element.matches(OPENED_CARD_PART_SELECTOR) ||
    element.querySelector(OPENED_CARD_PART_SELECTOR) !== null
  return isCard && element.getBoundingClientRect().height > 1
}

/** Whether an opened card is docked after `card`, nearer the composer, in `scroller`. */
export function openedAfter(card: HTMLElement, scroller: HTMLElement) {
  for (let node: Element | null = card; node && node !== scroller; node = node.parentElement) {
    for (let next = node.nextElementSibling; next; next = next.nextElementSibling) {
      if (opensInDock(next)) return true
    }
  }
  return false
}

/** Whether an opened card is docked before `card`, further from the composer, in `scroller`. */
export function openedBefore(card: HTMLElement, scroller: HTMLElement) {
  for (let node: Element | null = card; node && node !== scroller; node = node.parentElement) {
    for (let last = node.previousElementSibling; last; last = last.previousElementSibling) {
      if (opensInDock(last)) return true
    }
  }
  return false
}

/**
 * What pins at a card's bottom: its decisions, or the line that ends an opened queue, which is not
 * marked as decisions as it is there while the queue is folded too. The decisions pin above the
 * folded queue's line where that is pinned too, and their top is where the room ends either way.
 */
const PINNED_BOTTOM_SELECTOR = `[${DOCKED_ACTIONS_ATTRIBUTE}], [data-docked-card="line"]`

/**
 * How much taller than the room a target may be and still fit: layout at 110% and 125% is in
 * fractions of a pixel, and the opened queue's first message, 84.99px in a room of 84.5px, stayed
 * where it was, its end under the queue's line (the layout check). Its last half pixel is padding.
 */
const SUBPIXEL_FIT_PX = 1

/** Every row a small chat pins over a docked card's body: its heading, decisions, or queue's line. */
export const PINNED_ROW_SELECTOR = `[${DOCKED_HEADER_ATTRIBUTE}], ${PINNED_BOTTOM_SELECTOR}`

/** The card's row matching `selector` when it is pinned and `target` is not in it. */
function pinnedRow(card: HTMLElement, target: HTMLElement, selector: string) {
  const row = card.querySelector<HTMLElement>(selector)
  if (!row || row.contains(target) || getComputedStyle(row).position !== 'sticky') return null
  return row
}

/**
 * Whether focus came to `target` from the keyboard, not a mouse press. A press focuses the button
 * under it, and a reveal then scrolled the dock between press and release: the release landed on
 * something else and the click was lost (as for the "Allow…" choices).
 */
export function focusedByKeyboard(target: EventTarget): target is HTMLElement {
  return target instanceof HTMLElement && target.matches(':focus-visible')
}

/**
 * The height a folded request's line pinned at the top of `scroller` covers over `card`, opened
 * below it, or 0. A pinned line is stuck at the dock's top above an opened card and at its bottom
 * below one (`globals.css`).
 */
function lineAbove(scroller: HTMLElement, card: HTMLElement) {
  const line = scroller.querySelector<HTMLElement>('[data-request-folded]')
  if (!line || !(line.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING)) return 0
  return getComputedStyle(line).position === 'sticky' ? line.offsetHeight : 0
}

/**
 * Where `row`, pinned at the bottom of `port`, has its top while it is stuck there: above the folded
 * queue's line where that pins too (`globals.css`). Measured where the row sits now, at its card's
 * end above a line that scrolls with the dock, the room left a request's title 36px at 125% in the
 * smallest pop-out, so opening it left the dock at its end, the heading over the decisions.
 */
function stuckTop(port: DOMRect, row: HTMLElement) {
  const offset = Number.parseFloat(getComputedStyle(row).bottom) || 0
  return port.bottom - offset - row.getBoundingClientRect().height
}

/**
 * The room in `scroller` between `card`'s pinned rows for `target`, in the page's coordinates, as
 * it is once they are stuck, and the pinned heading that holds `target`, if one does.
 */
function roomBetweenPinnedRows(scroller: HTMLElement, card: HTMLElement, target: HTMLElement) {
  const port = scroller.getBoundingClientRect()
  // A pinned heading covers the dock's top by its height, wherever it is in the card, and by the
  // folded request's line pinned above it, which is its offset. A target in the heading, such as a
  // request's question, shows below that line. A card with no pinned heading, the opened queue in
  // a short chat, has its room under the line: its first message started under it.
  const heading = pinnedRow(card, target, `[${DOCKED_HEADER_ATTRIBUTE}]`)
  const offsetFrom = heading ?? pinnedRow(card, card, `[${DOCKED_HEADER_ATTRIBUTE}]`)
  const headingTop = offsetFrom ? Number.parseFloat(getComputedStyle(offsetFrom).top) || 0 : 0
  const actions = pinnedRow(card, target, PINNED_BOTTOM_SELECTOR)
  const covered = Math.max(headingTop + (heading?.offsetHeight ?? 0), lineAbove(scroller, card))
  return {
    top: port.top + covered,
    bottom: actions ? Math.min(port.bottom, stuckTop(port, actions)) : port.bottom,
    holder: offsetFrom?.contains(target) ? offsetFrom : null,
  }
}

/**
 * Scrolls the dock so `target`, taller than the room between `card`'s pinned rows, shows from its
 * top at the room's top: an opened queue's first message, which `revealInDock` leaves alone.
 */
export function showFromTop(card: HTMLElement, target: HTMLElement) {
  const scroller = scrollParent(card)
  if (!scroller) return
  const { top } = roomBetweenPinnedRows(scroller, card, target)
  scroller.scrollTop += target.getBoundingClientRect().top - top
}

/**
 * Scrolls the dock so `target`, in `card`, shows between the card's pinned heading and its pinned
 * decisions, which cover what scrolls under them (WCAG 2.4.11). With `from`, the dock shows from
 * there down when `target` still fits, such as from the card's top for its title. Returns false,
 * and leaves the dock alone, where the pinned rows leave no room for `target` between them: they
 * stay in view. A target in a popover, such as an "Allow…" choice, is drawn in the top layer,
 * placed by its own button and above the dock: scrolling the dock for it moved the request away
 * from under a press in progress, so it is left alone.
 */
export function revealInDock(card: HTMLElement, target: HTMLElement, from: HTMLElement = target) {
  const scroller = scrollParent(card)
  if (!scroller || target.closest('[popover]')) return true
  const { top: portTop, bottom, holder } = roomBetweenPinnedRows(scroller, card, target)
  const box = target.getBoundingClientRect()
  if (box.height > bottom - portTop + SUBPIXEL_FIT_PX) return false
  const start = from.getBoundingClientRect().top
  // A target in the pinned heading is where the heading starts the card, not where it is stuck:
  // measured stuck, a card whose body is over twice its room opened at its end.
  const end = holder ? start + holder.offsetHeight : box.bottom
  const top = end - start <= bottom - portTop ? start : box.top
  // Up to the room's top when above it, or down until the target's end clears the decisions.
  const by =
    top < portTop ? top - portTop : Math.min(Math.max(box.bottom - bottom, 0), top - portTop)
  scroller.scrollTop += by
  return true
}
