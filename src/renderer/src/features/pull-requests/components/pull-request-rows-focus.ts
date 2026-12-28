import type { KeyboardEvent } from 'react'
import { PULL_REQUEST_ROW_SELECTOR } from './PullRequestRow'

/**
 * The list's keyboard model: one row is a tab stop (the last focused, else the open request, else
 * the first), the arrow keys, Home and End move between rows across groups and hosts, and Enter or
 * Space opens the focused row, as a button does.
 */
export interface PullRequestRowsFocus {
  /** A row's addresses: its own, and its other copy's when it is a synced request. */
  readonly rowProps: (urls: readonly string[]) => {
    readonly selected: boolean
    /** The detail shows the row's other copy (a synced request's second address). */
    readonly otherOpen: boolean
    readonly tabbable: boolean
    readonly onOpen: (url: string) => void
    readonly onFocus: (url: string) => void
  }
}

export function rowsFocus(input: {
  readonly selected: string | null
  readonly tabStop: string | null
  readonly onOpen: (url: string) => void
  readonly onFocus: (url: string) => void
}) {
  const focus: PullRequestRowsFocus = {
    // A synced row is open, and holds the tab stop, by either copy.
    rowProps: (urls) => ({
      selected: input.selected !== null && urls.includes(input.selected),
      otherOpen: urls[1] !== undefined && urls[1] === input.selected,
      tabbable: input.tabStop !== null && urls.includes(input.tabStop),
      onOpen: input.onOpen,
      onFocus: input.onFocus,
    }),
  }
  return focus
}

const MOVES: Readonly<Record<string, (index: number, count: number) => number>> = {
  ArrowDown: (index, count) => Math.min(index + 1, count - 1),
  ArrowUp: (index) => Math.max(index - 1, 0),
  Home: () => 0,
  End: (_index, count) => count - 1,
}

/** Moves focus between the rows inside the element the key was pressed in. */
export function moveBetweenRows(event: KeyboardEvent<HTMLElement>) {
  const move = MOVES[event.key]
  if (move === undefined || event.altKey || event.metaKey || event.ctrlKey) return
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>(PULL_REQUEST_ROW_SELECTOR)]
  const focused = document.activeElement
  // A synced row's other-copy control moves as its row does.
  const row =
    focused instanceof HTMLElement && focused.dataset.prOtherCopyOf !== undefined
      ? focused.previousElementSibling
      : focused
  const index = rows.findIndex((entry) => entry === row)
  if (index < 0) return
  event.preventDefault()
  rows[move(index, rows.length)]?.focus()
}

/**
 * Whether `target` is in a row's list item (the row, its other-copy control, its Sessions line),
 * whose focus a fold keeps; a failed host's Retry or "Show more" is not.
 */
export function holdsRowFocus(target: EventTarget | null) {
  const item = target instanceof Element ? target.closest('li') : null
  return item?.querySelector(PULL_REQUEST_ROW_SELECTOR) != null
}

/** Focuses the row of `url` in `list`: a synced request's row stands for both its copies. */
export function focusRowOf(list: HTMLElement | null, url: string) {
  const rows = list?.querySelectorAll<HTMLElement>(PULL_REQUEST_ROW_SELECTOR) ?? []
  for (const row of rows) {
    if (row.dataset.url === url || row.dataset.otherUrl === url) {
      row.focus()
      return
    }
  }
}
