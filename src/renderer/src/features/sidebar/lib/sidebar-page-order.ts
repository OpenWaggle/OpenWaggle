import { SIDEBAR_PAGE_LABELS, type SidebarPageId } from '@/shared/lib/sidebar-pages'

/**
 * The page order with `page` moved to `index`, every other page keeping its order (ADR 0093,
 * decision 4). An index past either end lands at that end; a page not in the order changes nothing.
 */
export function movePageTo(order: readonly SidebarPageId[], page: SidebarPageId, index: number) {
  if (!order.includes(page)) return order
  const rest = order.filter((entry) => entry !== page)
  const target = Math.min(Math.max(index, 0), rest.length)
  return [...rest.slice(0, target), page, ...rest.slice(target)]
}

/** What a move announces: the page and where it now sits, "Memory, 3 of 10". */
export function pagePositionAnnouncement(order: readonly SidebarPageId[], page: SidebarPageId) {
  return `${SIDEBAR_PAGE_LABELS[page]}, ${String(order.indexOf(page) + 1)} of ${String(order.length)}`
}
