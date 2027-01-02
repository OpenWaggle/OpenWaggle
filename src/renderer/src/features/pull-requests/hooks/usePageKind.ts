import { useNavigate, useSearch } from '@tanstack/react-router'
import { useLayoutEffect, useRef, useState } from 'react'
import { PULL_REQUESTS_ISSUES_PAGE_ID } from '@/shared/lib/sidebar-pages'
import {
  itemOfAddress,
  kindOfAddress,
  restoredSearch,
  searchFor,
  steppedKind,
} from '../lib/page-address'
import { type PageKind, usePageKindStore } from '../state/page-kind-store'

/**
 * Which tab of Pull requests & Issues is showing, and the item open on it. Both come from the
 * page's link, so a link and Back reopen them; the link names a tab with an item or with `kind`,
 * and a bare one opens on the tab left last, with the item that tab had open. What the page shows
 * is kept for the next time (`usePageKindStore`), a restart too. Each tab keeps its own item: a
 * tab opens again on it when the person comes back to the tab.
 */
export function usePageKind() {
  const search = useSearch({ strict: false })
  const navigate = useNavigate()
  const last = usePageKindStore((state) => state.kind)
  const remember = usePageKindStore((state) => state.remember)
  const kind = kindOfAddress(search, last)
  const selected = itemOfAddress(search)
  // A page that opens on a bare link goes to the item it left open. Read once, as it opens.
  const [restored] = useState(() => restoredSearch(search, usePageKindStore.getState()))
  const restoring = useRef(restored !== null)

  useLayoutEffect(() => {
    if (restored === null) return
    void navigate({
      to: '/pages/$page',
      params: { page: PULL_REQUESTS_ISSUES_PAGE_ID },
      search: restored,
      replace: true,
    })
  }, [navigate, restored])

  useLayoutEffect(() => {
    // The bare link the page opened on is not the tab closing its item: the restore is next.
    if (restoring.current) {
      if (selected === null) return
      restoring.current = false
    }
    remember(kind, selected)
  }, [kind, selected, remember])

  function selectKind(target: PageKind) {
    if (target === kind) return
    void navigate({
      to: '/pages/$page',
      params: { page: PULL_REQUESTS_ISSUES_PAGE_ID },
      search: searchFor(target, usePageKindStore.getState().selected[target]),
    })
  }

  function step(direction: 1 | -1) {
    selectKind(steppedKind(kind, direction))
  }

  return { kind, selected, selectKind, step }
}
