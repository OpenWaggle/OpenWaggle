import { useEffect, useRef } from 'react'
import { focusRowOf, holdsRowFocus } from '../components/pull-request-rows-focus'

/*
 * Focus on a list row that a synced request's fold took away (ADR 0109). A row keeps its element
 * when its other copy joins it, but two rows of one request that join keep only one: the other
 * row's element goes, and the browser leaves focus on the page's body. The list then focuses the
 * row that now holds the last focused address. Chromium sends a removed element a `focusout`,
 * jsdom does not, so a `focusout` counts as leaving the list only when its element is still in
 * the document a task later; focus the person moved out of the list is left where it went. Focus
 * on another control in the list, such as a failed host's Retry, leaves no row to go back to: when
 * that control goes, focus does not jump to a row the person left.
 */

/** The list's panel, whose row focus outlives a fold; `rows` changes when the rows shown do. */
export function useRowFocusKept(focused: string | null, rows: string) {
  const panel = useRef<HTMLDivElement>(null)
  const inside = useRef(false)

  useEffect(() => {
    const node = panel.current
    if (node === null) return
    const enter = (event: FocusEvent) => {
      inside.current = holdsRowFocus(event.target)
    }
    let pending: ReturnType<typeof setTimeout> | undefined
    const leave = (event: FocusEvent) => {
      const left = event.target
      clearTimeout(pending)
      pending = setTimeout(() => {
        if (left instanceof Node && !left.isConnected) return
        // Focus that moved within the list was decided by its `focusin`.
        if (!node.contains(document.activeElement)) inside.current = false
      }, 0)
    }
    node.addEventListener('focusin', enter)
    node.addEventListener('focusout', leave)
    return () => {
      clearTimeout(pending)
      node.removeEventListener('focusin', enter)
      node.removeEventListener('focusout', leave)
    }
  }, [])

  // Read by the rows' effect, which runs when the rows change, not when focus moves between them.
  const lastFocused = useRef(focused)
  useEffect(() => {
    lastFocused.current = focused
  }, [focused])

  useEffect(() => {
    const lost = document.activeElement === null || document.activeElement === document.body
    const url = lastFocused.current
    if (inside.current && lost && url !== null && rows !== '') focusRowOf(panel.current, url)
  }, [rows])

  return panel
}
