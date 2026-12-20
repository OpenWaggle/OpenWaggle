import { SIDEBAR_PAGE_IDS, type SidebarPageId, isSidebarPageId } from '@/shared/lib/sidebar-pages'
import { SIDEBAR_ROW_PX } from '../constants/sidebar-layout'

/**
 * The sidebar view preferences ADR 0093 added: the order of Projects and Chats, the height of
 * Chats, the order and fold of Pages, the folds of Projects and Chats, and "Detailed rows" per
 * section. Each is read through a
 * sanitiser, so a hand-edited or half-written entry falls back to its default.
 */

export const SIDEBAR_SECTION_ORDERS = ['projects-first', 'chats-first'] as const
export type SidebarSectionOrder = (typeof SIDEBAR_SECTION_ORDERS)[number]
export const DEFAULT_SECTION_ORDER: SidebarSectionOrder = 'projects-first'

/** Five one-line rows, the prototype's Chats with "Detailed rows" off, as it starts. */
export const DEFAULT_CHATS_HEIGHT_PX = 5 * SIDEBAR_ROW_PX.chatOneLine
/** Bounds for a stored height; the layout clamps it again to what the window has room for. */
const CHATS_HEIGHT_STORED_MIN_PX = 0
export const CHATS_HEIGHT_STORED_MAX_PX = 4000

export type SidebarDetailedRowsSection = 'pinned' | 'projects' | 'chats'
export type SidebarDetailedRows = Readonly<Record<SidebarDetailedRowsSection, boolean>>
export const DEFAULT_DETAILED_ROWS: SidebarDetailedRows = {
  pinned: false,
  projects: false,
  chats: false,
}

export function sanitizeSectionOrder(value: unknown) {
  return SIDEBAR_SECTION_ORDERS.find((order) => order === value) ?? DEFAULT_SECTION_ORDER
}

export function clampChatsHeightPx(value: number) {
  return Math.round(
    Math.min(CHATS_HEIGHT_STORED_MAX_PX, Math.max(CHATS_HEIGHT_STORED_MIN_PX, value)),
  )
}

export function sanitizeChatsHeightPx(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_CHATS_HEIGHT_PX
  return clampChatsHeightPx(value)
}

/**
 * Every page once, in the person's order: unknown ids and repeats are dropped, and a page the
 * saved order does not name (one added in a later version) joins at the end.
 */
export function sanitizePageOrder(value: unknown) {
  // A Set keeps the first place of each page, in insertion order.
  const order = new Set<SidebarPageId>()
  if (Array.isArray(value)) {
    for (const entry of value) {
      if (typeof entry === 'string' && isSidebarPageId(entry)) order.add(entry)
    }
  }
  for (const id of SIDEBAR_PAGE_IDS) order.add(id)
  return [...order]
}

export function sanitizeBoolean(value: unknown, fallback: boolean) {
  return typeof value === 'boolean' ? value : fallback
}

export function sanitizeDetailedRows(value: unknown) {
  if (value === null || typeof value !== 'object') return DEFAULT_DETAILED_ROWS
  const read = (key: SidebarDetailedRowsSection) => {
    const field: unknown = Reflect.get(value, key)
    return sanitizeBoolean(field, DEFAULT_DETAILED_ROWS[key])
  }
  return {
    pinned: read('pinned'),
    projects: read('projects'),
    chats: read('chats'),
  } satisfies SidebarDetailedRows
}

/** Two orders name the same pages in the same places. */
export function samePageOrder(a: readonly SidebarPageId[], b: readonly SidebarPageId[]) {
  return a.length === b.length && a.every((id, index) => id === b[index])
}
