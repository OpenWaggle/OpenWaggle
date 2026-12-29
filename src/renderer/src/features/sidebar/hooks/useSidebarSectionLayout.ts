import { useLayoutEffect, useRef, useState } from 'react'
import { SIDEBAR_PAGE_IDS, SIDEBAR_PAGES_SHOWN } from '@/shared/lib/sidebar-pages'
import {
  SIDEBAR_PINNED_MAX_ROWS,
  SIDEBAR_PROJECTS_MIN_ROWS,
  SIDEBAR_ROW_PX,
  SIDEBAR_SQUEEZED_MIN_ROWS,
} from '../constants/sidebar-layout'
import { sidebarSectionLayout } from '../lib/sidebar-section-layout'
import { useSidebarViewStore } from '../state/sidebar-view-store'

/**
 * The height an element is given, as its `ResizeObserver` reports it. `null` until it is
 * measured, and for a zero height, so a layout before measuring squeezes nothing.
 *
 * It is measured once before the first paint as well: the sections unmount while the search list
 * is open, and waiting for the observer's first report drew them at full size for a frame when
 * they came back in a short window.
 */
function useObservedHeight() {
  const ref = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState<number | null>(null)

  useLayoutEffect(() => {
    const element = ref.current
    if (element === null) return
    const mounted = element.getBoundingClientRect().height
    if (mounted > 0) setHeight(Math.floor(mounted))
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      const next = entries.at(-1)?.contentRect.height
      if (next === undefined) return
      setHeight(next > 0 ? Math.floor(next) : null)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  return { ref, height }
}

/**
 * The sections' heights for the space the sidebar gives them (`sidebarSectionLayout`). Put `ref`
 * on the element that holds the sections and takes the sidebar's spare height: its own height
 * must not depend on what it holds, or measuring it would feed back into the layout.
 *
 * `rowPx` is the height one row takes in each section as that section draws it now, one line or
 * two ("Detailed rows"), so each section's rows are counted at their own height.
 */
export function useSidebarSectionLayout(
  counts: { readonly pinned: number; readonly chats: number },
  rowPx: { readonly pinned: number; readonly chats: number; readonly projects: number },
) {
  const { ref, height } = useObservedHeight()
  const chatsHeightPx = useSidebarViewStore((state) => state.chatsHeightPx)
  const pagesFolded = useSidebarViewStore((state) => state.pagesFolded)
  const projectsFolded = useSidebarViewStore((state) => state.projectsFolded)
  const chatsFolded = useSidebarViewStore((state) => state.chatsFolded)
  const layout = sidebarSectionLayout({
    availablePx: height,
    headingPx: SIDEBAR_ROW_PX.heading,
    toolbarPx: SIDEBAR_ROW_PX.toolbar,
    squeezedMinRows: SIDEBAR_SQUEEZED_MIN_ROWS,
    pages: {
      total: SIDEBAR_PAGE_IDS.length,
      shownMax: SIDEBAR_PAGES_SHOWN,
      rowPx: SIDEBAR_ROW_PX.page,
      folded: pagesFolded,
    },
    pinned: {
      count: counts.pinned,
      maxRows: SIDEBAR_PINNED_MAX_ROWS,
      rowPx: rowPx.pinned,
    },
    chats: {
      count: counts.chats,
      heightPx: chatsHeightPx,
      rowPx: rowPx.chats,
      handlePx: SIDEBAR_ROW_PX.chatsResizeHandle,
      folded: chatsFolded,
    },
    projects: {
      minRows: SIDEBAR_PROJECTS_MIN_ROWS,
      rowPx: rowPx.projects,
      folded: projectsFolded,
    },
  })
  return { ref, layout }
}
