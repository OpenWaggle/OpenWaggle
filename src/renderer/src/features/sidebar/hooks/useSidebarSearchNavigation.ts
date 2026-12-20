import { useState } from 'react'
import type { SidebarSearchKey } from '../model'

interface SidebarSearchHighlight {
  /** The search the highlight was made in, so a new query or chip starts without one. */
  readonly searchKey: string
  readonly id: string
  /** Where the row was in the list, which is where the highlight stays if the row leaves. */
  readonly index: number
  /** An arrow key moved it, not the pointer, so the list brings the row into view. */
  readonly byKey: boolean
}

/**
 * The keyboard highlight of the search list, which the field moves while it keeps focus.
 *
 * The highlight follows a Session, not a position: rows never move under it (a late Host page is
 * added after the shown rows). When the highlighted Session leaves the list (it finished while a
 * State chip's list was open, or was archived), the row that took its place is highlighted, or the
 * last row when it was the last, so Enter never opens the best match in place of the row the
 * person had chosen. ArrowDown stops at the last row rather than wrapping, because the end of a
 * paged list is not its last row; ArrowUp stops at the first, and with no highlight yet it goes to
 * the last row. Enter opens the highlighted row, or the best match when none is highlighted.
 */
export function useSidebarSearchNavigation(input: {
  readonly searchKey: string
  readonly resultIds: readonly string[]
  readonly onOpen: (id: string) => void
}) {
  const [highlight, setHighlight] = useState<SidebarSearchHighlight | null>(null)
  const ids = input.resultIds
  const kept = highlight !== null && highlight.searchKey === input.searchKey ? highlight : null
  const highlightedId =
    kept === null
      ? null
      : ids.includes(kept.id)
        ? kept.id
        : (ids[Math.min(kept.index, ids.length - 1)] ?? null)

  function highlightRow(id: string, byKey: boolean) {
    setHighlight({ searchKey: input.searchKey, id, index: ids.indexOf(id), byKey })
  }

  function handleListKey(key: SidebarSearchKey) {
    const first = ids[0]
    if (first === undefined) return
    if (key === 'Enter') {
      input.onOpen(highlightedId ?? first)
      return
    }
    const index = highlightedId === null ? -1 : ids.indexOf(highlightedId)
    const next =
      key === 'ArrowDown'
        ? Math.min(index + 1, ids.length - 1)
        : index === -1
          ? ids.length - 1
          : Math.max(index - 1, 0)
    highlightRow(ids[next] ?? first, true)
  }

  return {
    highlightedId,
    /** The highlight came from an arrow key, so the list keeps its row in view. */
    highlightedByKey: highlightedId !== null && kept?.byKey === true,
    /** The pointer is over a row. */
    highlightId: (id: string) => highlightRow(id, false),
    handleListKey,
  }
}
