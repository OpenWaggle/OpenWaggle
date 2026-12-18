import { useState } from 'react'
import type { SidebarSearchKey } from '../model'

interface SidebarSearchHighlight {
  /** The search the highlight was made in, so a new query or chip starts without one. */
  readonly searchKey: string
  readonly id: string
}

/**
 * The keyboard highlight of the search list, which the field moves while it keeps focus.
 *
 * The highlight follows a Session, not a position: rows never move under it (a late Host page is
 * added after the shown rows), and a row that leaves the list takes the highlight with it.
 * ArrowDown and ArrowUp stop at the ends rather than wrapping, because the end of a paged list is
 * not its last row. Enter opens the highlighted row, or the best match when none is highlighted.
 */
export function useSidebarSearchNavigation(input: {
  readonly searchKey: string
  readonly resultIds: readonly string[]
  readonly onOpen: (id: string) => void
}) {
  const [highlight, setHighlight] = useState<SidebarSearchHighlight | null>(null)
  const highlightedId =
    highlight !== null &&
    highlight.searchKey === input.searchKey &&
    input.resultIds.includes(highlight.id)
      ? highlight.id
      : null

  function highlightId(id: string) {
    setHighlight({ searchKey: input.searchKey, id })
  }

  function handleListKey(key: SidebarSearchKey) {
    const ids = input.resultIds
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
    highlightId(ids[next] ?? first)
  }

  return { highlightedId, highlightId, handleListKey }
}
