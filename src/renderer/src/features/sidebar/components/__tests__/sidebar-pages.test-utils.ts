import { fireEvent, screen } from '@testing-library/react'
import { SIDEBAR_PAGE_IDS, type SidebarPageId } from '@/shared/lib/sidebar-pages'
import type { SidebarSectionLayout } from '../../lib/sidebar-section-layout'
import { useSidebarViewStore } from '../../state/sidebar-view-store'

export const LAYOUT: SidebarSectionLayout = {
  pagesShown: 5,
  pagesMore: true,
  pagesFolded: false,
  pagesFoldedForSpace: false,
  pinnedRows: 0,
  chatsBodyPx: 0,
  chatsResizable: false,
  chatsHeightLimitPx: null,
}

/** The order with `pages` moved to the end, behind More. */
export function orderWithLast(pages: readonly SidebarPageId[]) {
  return [...SIDEBAR_PAGE_IDS.filter((page) => !pages.includes(page)), ...pages]
}

export const row = (page: SidebarPageId) => {
  const element = document.querySelector<HTMLElement>(
    `[data-qa="sidebar-page-row"][data-page="${page}"]`,
  )
  if (!element) throw new Error(`No row for ${page}`)
  return element
}
export const pageOrder = () => useSidebarViewStore.getState().pageOrder
export const moreRow = () => document.querySelector<HTMLElement>('[data-qa="sidebar-pages-more"]')
export const openMore = () => {
  const more = moreRow()
  if (!more) throw new Error('No More row')
  fireEvent.click(more)
  return screen.getByRole('menu', { name: 'More pages' })
}

/** A DataTransfer stand-in with `types`, which jsdom does not implement. */
export function makeDataTransfer() {
  const store = new Map<string, string>()
  return {
    effectAllowed: 'none',
    get types() {
      return [...store.keys()]
    },
    setData: (format: string, value: string) => store.set(format, value),
    getData: (format: string) => store.get(format) ?? '',
  }
}
