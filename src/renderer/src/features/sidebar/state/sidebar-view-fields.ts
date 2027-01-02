import {
  isSidebarPageId,
  PULL_REQUESTS_ISSUES_PAGE_ID,
  SIDEBAR_PAGE_IDS,
  type SidebarPageId,
} from '@/shared/lib/sidebar-pages'
import { SIDEBAR_ROW_PX, type SidebarRowDensity } from '../constants/sidebar-layout'

/**
 * The sidebar view preferences ADR 0093 added (including the 2026-12-27 amendment for 3-density
 * flush cards and configurable card telemetry). Each field is read through a sanitiser, so a
 * hand-edited or half-written entry falls back to its default.
 */

export const SIDEBAR_SECTION_ORDERS = ['projects-first', 'chats-first'] as const
export type SidebarSectionOrder = (typeof SIDEBAR_SECTION_ORDERS)[number]
export const DEFAULT_SECTION_ORDER: SidebarSectionOrder = 'projects-first'

export const SIDEBAR_ROW_DENSITIES: readonly SidebarRowDensity[] = ['oneline', 'compact', 'card']

/** Five one-line rows, the prototype's Chats height baseline. */
export const DEFAULT_CHATS_HEIGHT_PX = 5 * SIDEBAR_ROW_PX.chatOneLine
/** Bounds for a stored height; the layout clamps it again to what the window has room for. */
const CHATS_HEIGHT_STORED_MIN_PX = 0
export const CHATS_HEIGHT_STORED_MAX_PX = 4000

export type SidebarDetailedRowsSection = 'pinned' | 'projects' | 'chats'
export type SidebarDetailedRows = Readonly<Record<SidebarDetailedRowsSection, boolean>>
export type SidebarRowDensityMap = Readonly<Record<SidebarDetailedRowsSection, SidebarRowDensity>>

/** Fresh-install defaults (ADR 0093, 2026-12-27 amendment): 3-Zone Card in Projects, Compact Card in Pinned & Chats. */
export const DEFAULT_ROW_DENSITY: SidebarRowDensityMap = {
  pinned: 'compact',
  projects: 'card',
  chats: 'compact',
}

export const DEFAULT_DETAILED_ROWS: SidebarDetailedRows = {
  pinned: false,
  projects: false,
  chats: false,
}

/** User-configurable telemetry and behaviour toggles for sidebar Session cards. */
export interface SidebarRowDisplayPrefs {
  readonly showBranch: boolean
  readonly showWorktreeDiff: boolean
  readonly showDuration: boolean
  readonly showChangeRequest: boolean
  readonly showTint: boolean
  readonly autoFoldQuietIdle: boolean
  readonly showMergedCleanupBanner: boolean
  readonly autoArchiveMerged: boolean
}

export const DEFAULT_ROW_DISPLAY_PREFS: SidebarRowDisplayPrefs = {
  showBranch: true,
  showWorktreeDiff: true,
  showDuration: true,
  showChangeRequest: true,
  showTint: true,
  autoFoldQuietIdle: true,
  showMergedCleanupBanner: true,
  autoArchiveMerged: false,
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

const PAGE_ORDER_BEFORE_PULL_REQUESTS: readonly SidebarPageId[] = [
  'scheduled',
  'memory',
  'usage',
  'archived',
  'skills',
  'agents',
  'extensions',
  'mcp',
  'waggle',
]

function matchesOrder(order: readonly SidebarPageId[], expected: readonly SidebarPageId[]) {
  return order.length === expected.length && order.every((id, index) => id === expected[index])
}

/**
 * The order an install that never arranged its pages stored before Pull requests joined the list.
 * The Issues page's old row drops out as an unknown id, which leaves the current default (Pull
 * requests & Issues first) for an install that never moved its rows.
 */
function isPreviousDefaultPageOrder(order: readonly SidebarPageId[]) {
  return matchesOrder(order, PAGE_ORDER_BEFORE_PULL_REQUESTS)
}

/** A stored page id as it is now: the Pull requests page keeps its place as Pull requests & Issues. */
function currentPageId(entry: string) {
  const id = entry === 'pull-requests' ? PULL_REQUESTS_ISSUES_PAGE_ID : entry
  return isSidebarPageId(id) ? id : null
}

export function sanitizePageOrder(value: unknown) {
  const order = new Set<SidebarPageId>()
  if (Array.isArray(value)) {
    for (const entry of value) {
      const id = typeof entry === 'string' ? currentPageId(entry) : null
      if (id !== null) order.add(id)
    }
  }
  if (isPreviousDefaultPageOrder([...order])) return [...SIDEBAR_PAGE_IDS]
  for (const id of SIDEBAR_PAGE_IDS) order.add(id)
  return [...order]
}

export function sanitizeBoolean(value: unknown, fallback: boolean) {
  return typeof value === 'boolean' ? value : fallback
}

function sanitizeDensity(value: unknown, fallback: SidebarRowDensity) {
  return SIDEBAR_ROW_DENSITIES.find((density) => density === value) ?? fallback
}

export function detailedRowsFromDensity(density: SidebarRowDensityMap) {
  return {
    pinned: density.pinned !== 'oneline',
    projects: density.projects !== 'oneline',
    chats: density.chats !== 'oneline',
  } satisfies SidebarDetailedRows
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

/**
 * Upgrade path for ADR 0093's 2026-12-27 amendment:
 * - If `rowDensity` is saved, read each section with fresh-install defaults as fallback.
 * - Otherwise, if legacy `detailedRows` is saved, map `true` → `'card'` and `false` → `'oneline'`
 *   so existing compact users keep one-line density while gaining the flush layout.
 * - Otherwise (fresh install), use `DEFAULT_ROW_DENSITY` (`card` in Projects, `compact` in Pinned/Chats).
 */
export function sanitizeRowDensity(value: unknown, legacyDetailedRows: unknown) {
  if (value !== null && typeof value === 'object') {
    const read = (key: SidebarDetailedRowsSection) =>
      sanitizeDensity(Reflect.get(value, key), DEFAULT_ROW_DENSITY[key])
    return {
      pinned: read('pinned'),
      projects: read('projects'),
      chats: read('chats'),
    } satisfies SidebarRowDensityMap
  }
  if (legacyDetailedRows !== null && typeof legacyDetailedRows === 'object') {
    const legacy = sanitizeDetailedRows(legacyDetailedRows)
    return {
      pinned: legacy.pinned ? 'card' : 'oneline',
      projects: legacy.projects ? 'card' : 'oneline',
      chats: legacy.chats ? 'card' : 'oneline',
    } satisfies SidebarRowDensityMap
  }
  return DEFAULT_ROW_DENSITY
}

export function sanitizeRowDisplayPrefs(value: unknown) {
  if (value === null || typeof value !== 'object') return DEFAULT_ROW_DISPLAY_PREFS
  const read = (key: keyof SidebarRowDisplayPrefs) =>
    sanitizeBoolean(Reflect.get(value, key), DEFAULT_ROW_DISPLAY_PREFS[key])
  return {
    showBranch: read('showBranch'),
    showWorktreeDiff: read('showWorktreeDiff'),
    showDuration: read('showDuration'),
    showChangeRequest: read('showChangeRequest'),
    showTint: read('showTint'),
    autoFoldQuietIdle: read('autoFoldQuietIdle'),
    showMergedCleanupBanner: read('showMergedCleanupBanner'),
    autoArchiveMerged: read('autoArchiveMerged'),
  } satisfies SidebarRowDisplayPrefs
}

/** Two orders name the same pages in the same places. */
export function samePageOrder(a: readonly SidebarPageId[], b: readonly SidebarPageId[]) {
  return a.length === b.length && a.every((id, index) => id === b[index])
}
