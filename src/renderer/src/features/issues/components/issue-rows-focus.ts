import type { KeyboardEvent } from 'react'

export const ISSUE_ROW_SELECTOR = '[data-issue-row]'

const MOVES: Readonly<Record<string, (index: number, count: number) => number>> = {
  ArrowDown: (index, count) => Math.min(index + 1, count - 1),
  ArrowUp: (index) => Math.max(index - 1, 0),
  Home: () => 0,
  End: (_index, count) => count - 1,
}

export function moveBetweenIssueRows(event: KeyboardEvent<HTMLElement>) {
  const move = MOVES[event.key]
  if (move === undefined || event.altKey || event.metaKey || event.ctrlKey) return
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>(ISSUE_ROW_SELECTOR)]
  const focused = document.activeElement
  const index = rows.findIndex((entry) => entry === focused)
  if (index < 0) return
  event.preventDefault()
  rows[move(index, rows.length)]?.focus()
}

export function focusIssueRowOf(list: HTMLElement | null, url: string) {
  const rows = list?.querySelectorAll<HTMLElement>(ISSUE_ROW_SELECTOR) ?? []
  for (const row of rows) {
    if (row.dataset.url === url) {
      row.focus()
      return
    }
  }
}
