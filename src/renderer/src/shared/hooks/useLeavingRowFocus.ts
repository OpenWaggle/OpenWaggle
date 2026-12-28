import { type FocusEvent, useLayoutEffect, useRef } from 'react'

/**
 * Names a control whose focus is kept when it leaves (`restore`, `dismiss`), and its kind: focus
 * lands on the same kind in the next row. A row without that kind gets its first named control.
 * A row that takes focus itself (a `treeitem`) names itself, which covers the controls inside it.
 * Focus on a control with no name is left alone.
 */
const FOCUS_KIND_ATTRIBUTE = 'data-focus-kind'

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), a[href], [tabindex]'

interface LeavingRowFocusOptions<Container extends HTMLElement> {
  /** Selector of the list's rows; without it, focus that leaves goes to `fallback`. */
  readonly rows?: string
  /** Where focus goes when no row is left: the list's heading or the control beside it. */
  readonly fallback?: (container: Container | null) => HTMLElement | null
  /** The control of a neighbouring row to focus, when it is not the one that left. */
  readonly controlOf?: (row: Element) => HTMLElement | null
  /** The row an element outside every row stands for, such as a task's detail for its row. */
  readonly rowOf?: (element: Element, container: Container) => Element | null
}

interface FocusedPlace {
  readonly element: Element
  readonly row: Element | null
  readonly control: string | null
}

function focusableIn(element: Element) {
  if (element.matches(FOCUSABLE)) return element instanceof HTMLElement ? element : null
  return element.querySelector<HTMLElement>(FOCUSABLE)
}

/** The row's control of `kind`, else its first named control, else the row itself. */
function controlIn(row: Element, kind: string | null) {
  const named = (element: Element, selector: string) =>
    element.matches(selector) ? element : element.querySelector(selector)
  const sameKind = kind === null ? null : named(row, `[${FOCUS_KIND_ATTRIBUTE}="${kind}"]`)
  return focusableIn(sameKind ?? named(row, `[${FOCUS_KIND_ATTRIBUTE}]`) ?? row)
}

/** The control in the first row after `left` still shown, else in the last before. */
function neighbourOf(
  rows: readonly Element[],
  left: Element,
  controlOf: (row: Element) => HTMLElement | null,
  within: Node,
) {
  const at = rows.indexOf(left)
  if (at === -1) return null
  const candidates = [...rows.slice(at + 1), ...rows.slice(0, at).reverse()]
  for (const row of candidates) {
    if (!row.isConnected || !within.contains(row)) continue
    const control = controlOf(row)
    if (control !== null) return control
  }
  return null
}

/** The focused element, while it is still shown; null once focus fell to the page's body. */
function shownFocus() {
  const active = document.activeElement
  return active !== null && active !== document.body && active.isConnected ? active : null
}

/** Whether `target` is in a dialog opened from the list, which leaves its opener remembered. */
function inDialogOf(target: Element, container: Element) {
  const dialog = target.closest('dialog')
  return dialog !== null && dialog !== container && container.contains(dialog)
}

function placeOf<Container extends HTMLElement>(
  target: Element,
  container: Container,
  options: LeavingRowFocusOptions<Container>,
) {
  const row = options.rows === undefined ? null : target.closest(options.rows)
  const place: FocusedPlace = {
    element: target,
    row:
      row !== null && container.contains(row) ? row : (options.rowOf?.(target, container) ?? null),
    control:
      target.closest(`[${FOCUS_KIND_ATTRIBUTE}]`)?.getAttribute(FOCUS_KIND_ATTRIBUTE) ?? null,
  }
  return place
}

/** The place focus was on when it went with what left; null while it is still shown. */
function leftPlace(place: FocusedPlace | null) {
  // Only a named control's focus is kept (`data-focus-kind`).
  if (place?.control === undefined || place.control === null) return null
  // Focus fell for another reason, such as a menu closing: what it was on is still shown.
  if (place.element.isConnected || place.row?.isConnected === true) return null
  return place
}

/**
 * Keeps keyboard focus when a row leaves its list at the click, before the Host answers
 * (memory: session-removal). The control that was focused goes with its row and the browser
 * drops focus to the page's body, so a keyboard or screen-reader user loses their place. Focus
 * then moves to the same kind of control in the next row, else in the previous one, else to
 * `fallback`. It moves only when focus was inside what left: a person who moved focus elsewhere
 * keeps it there, and a row the Host brings back after a refusal leaves focus where it is.
 *
 * Spread the result on the list's container. React's focus events bubble out of portals, so a
 * row's portaled menu or dialog counts as inside, and focus there leaves the row it came from
 * remembered: closing the menu as its row leaves still lands on the next row. Chromium sends a
 * removed element a `focusout`, jsdom does not, so a `focusout` counts as leaving only when its
 * element is still in the document a task later (`useRowFocusKept` does the same).
 */
export function useLeavingRowFocus<Container extends HTMLElement>(
  options: LeavingRowFocusOptions<Container> = {},
) {
  const ref = useRef<Container>(null)
  const within = useRef(false)
  const last = useRef<FocusedPlace | null>(null)
  // The rows in document order as last seen with focus inside, so a row that left has a place.
  const rows = useRef<readonly Element[]>([])
  const blurCheck = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  /** Records the rows and, when it is the list's own, where focus is now. */
  function track(target: EventTarget | null) {
    const container = ref.current
    if (container === null) return
    rows.current = options.rows === undefined ? [] : [...container.querySelectorAll(options.rows)]
    if (!(target instanceof Element) || !container.contains(target)) return
    if (!inDialogOf(target, container)) last.current = placeOf(target, container, options)
  }

  useLayoutEffect(() => () => clearTimeout(blurCheck.current), [])

  // Every commit: a row leaves on whichever render hides it.
  useLayoutEffect(() => {
    if (!within.current) return
    const active = shownFocus()
    if (active !== null) {
      track(active)
      return
    }
    const place = leftPlace(last.current)
    if (place === null) return
    within.current = false
    const container = ref.current
    const neighbour =
      place.row === null
        ? null
        : neighbourOf(
            rows.current,
            place.row,
            options.controlOf ?? ((row) => controlIn(row, place.control)),
            container ?? document,
          )
    const next = neighbour ?? options.fallback?.(container) ?? null
    next?.focus()
  })

  return {
    ref,
    onFocus: (event: FocusEvent<HTMLElement>) => {
      clearTimeout(blurCheck.current)
      within.current = true
      track(event.target)
    },
    onBlur: (event: FocusEvent<HTMLElement>) => {
      // Focus moving to another element: back inside, the `focus` that follows says so.
      if (event.relatedTarget !== null) {
        within.current = false
        return
      }
      const left = event.target
      clearTimeout(blurCheck.current)
      blurCheck.current = setTimeout(() => {
        // A removed element is a row leaving, and the window losing focus keeps its element.
        if (!left.isConnected || document.activeElement === left) return
        within.current = false
      }, 0)
    },
  }
}
