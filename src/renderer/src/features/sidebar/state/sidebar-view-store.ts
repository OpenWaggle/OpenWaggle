import { create } from 'zustand'
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware'
import { SIDEBAR_PAGE_IDS, type SidebarPageId } from '@/shared/lib/sidebar-pages'
import { SIDEBAR_SORT_MODES, type SidebarSessionSortMode } from '../lib/sidebar-sort'
import {
  clampChatsHeightPx,
  DEFAULT_CHATS_HEIGHT_PX,
  DEFAULT_DETAILED_ROWS,
  DEFAULT_SECTION_ORDER,
  type SidebarDetailedRows,
  type SidebarDetailedRowsSection,
  type SidebarSectionOrder,
  samePageOrder,
  sanitizeBoolean,
  sanitizeChatsHeightPx,
  sanitizeDetailedRows,
  sanitizePageOrder,
  sanitizeSectionOrder,
} from './sidebar-view-fields'

const STORAGE_KEY = 'openwaggle:sidebar-view:v1'
const WRITE_DELAY_MS = 500

export const DEFAULT_SESSION_SORT_MODE: SidebarSessionSortMode = 'recent'

/**
 * Sidebar view state that outlives a launch.
 *
 * Only preferences the user authored by hand live here: the sort, collapsed projects, and the
 * section preferences of ADR 0093 (`sidebar-view-fields.ts`). Collapsing nine projects to focus
 * on one is work, and losing it on restart threw that work away. Sidebar search and its State
 * chip are deliberately absent: a search left over from three days ago would open the app on a
 * list of results with no memory of why. Sorting and collapsing rearrange, and rearrangement is
 * safe to remember.
 */
interface SidebarViewState {
  readonly sessionSortMode: SidebarSessionSortMode
  /**
   * Expansion by project path, not a set of collapsed paths.
   *
   * A record makes an unknown project `undefined`, so a default can apply, and it holds
   * one fact per project. Two sets, one collapsed and one expanded, can disagree about
   * the same project and there is no correct way to resolve that.
   */
  readonly projectExpandedByPath: Readonly<Record<string, boolean>>
  /** Which of Projects and Chats comes first (ADR 0093). Every other section keeps its place. */
  readonly sectionOrder: SidebarSectionOrder
  /** The most Chats grows to before it scrolls, set by dragging its edge. */
  readonly chatsHeightPx: number
  /** Every Sidebar page once, in the person's order. */
  readonly pageOrder: readonly SidebarPageId[]
  /** The person folded Pages to its heading. A short window folding it does not set this. */
  readonly pagesFolded: boolean
  /** The person folded Projects to its heading; Chats then takes the spare height. */
  readonly projectsFolded: boolean
  /** The person folded Chats to its heading. */
  readonly chatsFolded: boolean
  /** "Detailed rows" per section: the second line with state, phase and branch. */
  readonly detailedRows: SidebarDetailedRows
  readonly setSessionSortMode: (mode: SidebarSessionSortMode) => void
  readonly setProjectExpanded: (projectPath: string, expanded: boolean) => void
  /**
   * Show a project the person just added to or moved into: expand it and unfold Projects, so the
   * result of their own action is in view (`docs/specs/sidebar-sections.md`, decision 24).
   */
  readonly revealProject: (projectPath: string) => void
  readonly toggleProjectExpanded: (projectPath: string) => void
  readonly forgetProject: (projectPath: string) => void
  readonly setSectionOrder: (order: SidebarSectionOrder) => void
  readonly setChatsHeightPx: (heightPx: number) => void
  readonly setPageOrder: (order: readonly SidebarPageId[]) => void
  readonly setPagesFolded: (folded: boolean) => void
  readonly setProjectsFolded: (folded: boolean) => void
  readonly setChatsFolded: (folded: boolean) => void
  readonly toggleDetailedRows: (section: SidebarDetailedRowsSection) => void
}

/** Projects are expanded until the user collapses one. */
export function isProjectExpanded(
  projectExpandedByPath: Readonly<Record<string, boolean>>,
  projectPath: string,
) {
  return projectExpandedByPath[projectPath] ?? true
}

/** Memory-backed storage so the store is safe to construct without a DOM (tests). */
function resolveStorage() {
  if (typeof window !== 'undefined') return window.localStorage
  const memory = new Map<string, string>()
  return {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, value) => {
      memory.set(key, value)
    },
    removeItem: (key) => {
      memory.delete(key)
    },
  } satisfies StateStorage
}

/**
 * Defer writes, coalesce them, and skip writes that would not change anything.
 *
 * `localStorage.setItem` is synchronous and serialising runs on the renderer thread, so
 * writing on every click puts JSON work directly in the interaction path. Collapsing four
 * projects quickly should cost one write, not four. Pending writes flush on `pagehide` so
 * quitting the app does not discard the last change.
 *
 * The value check matters because zustand's persist middleware writes after every
 * `setState`, including calls where a mutator returned the identical state. Comparing the
 * serialised payload is what makes a no-op click cost no disk write at all.
 */
function debouncedStorage(inner: StateStorage, delayMs = WRITE_DELAY_MS) {
  const pending = new Map<string, string>()
  const lastWritten = new Map<string, string>()
  let timer: ReturnType<typeof setTimeout> | null = null

  function flush() {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    for (const [key, value] of pending) {
      if (lastWritten.get(key) === value) continue
      inner.setItem(key, value)
      lastWritten.set(key, value)
    }
    pending.clear()
  }

  if (typeof window !== 'undefined') window.addEventListener('pagehide', flush)

  return {
    getItem: (key) => {
      const queued = pending.get(key)
      if (queued !== undefined) return queued
      const stored = inner.getItem(key)
      if (typeof stored === 'string') lastWritten.set(key, stored)
      return stored
    },
    setItem: (key, value) => {
      if (lastWritten.get(key) === value && !pending.has(key)) return
      pending.set(key, value)
      if (timer === null) timer = setTimeout(flush, delayMs)
    },
    removeItem: (key) => {
      pending.delete(key)
      lastWritten.delete(key)
      inner.removeItem(key)
    },
  } satisfies StateStorage
}

function sanitizeSortMode(value: unknown) {
  return SIDEBAR_SORT_MODES.find((mode) => mode === value) ?? DEFAULT_SESSION_SORT_MODE
}

/** Read one property off an unknown payload without asserting its shape. */
function readField(source: unknown, key: string) {
  if (source === null || typeof source !== 'object') return undefined
  const result: unknown = Reflect.get(source, key)
  return result
}

/** Keep only string keys mapped to booleans, so a corrupt entry cannot poison the rest. */
function sanitizeExpandedByPath(value: unknown) {
  const result: Record<string, boolean> = {}
  if (value === null || typeof value !== 'object') return result
  for (const path of Object.keys(value)) {
    const expanded: unknown = Reflect.get(value, path)
    if (path.length > 0 && typeof expanded === 'boolean') result[path] = expanded
  }
  return result
}

export const useSidebarViewStore = create<SidebarViewState>()(
  persist(
    (set) => ({
      sessionSortMode: DEFAULT_SESSION_SORT_MODE,
      projectExpandedByPath: {},
      sectionOrder: DEFAULT_SECTION_ORDER,
      chatsHeightPx: DEFAULT_CHATS_HEIGHT_PX,
      pageOrder: SIDEBAR_PAGE_IDS,
      pagesFolded: false,
      projectsFolded: false,
      chatsFolded: false,
      detailedRows: DEFAULT_DETAILED_ROWS,

      // Every mutator returns the identical state object when nothing changes, so an
      // unchanged click causes no re-render and no write.
      setSessionSortMode: (mode) =>
        set((state) => (state.sessionSortMode === mode ? state : { sessionSortMode: mode })),

      setProjectExpanded: (projectPath, expanded) =>
        set((state) => {
          if (isProjectExpanded(state.projectExpandedByPath, projectPath) === expanded) return state
          return {
            projectExpandedByPath: { ...state.projectExpandedByPath, [projectPath]: expanded },
          }
        }),

      revealProject: (projectPath) =>
        set((state) => {
          const expanded = isProjectExpanded(state.projectExpandedByPath, projectPath)
          if (expanded && !state.projectsFolded) return state
          return {
            projectsFolded: false,
            projectExpandedByPath: { ...state.projectExpandedByPath, [projectPath]: true },
          }
        }),

      toggleProjectExpanded: (projectPath) =>
        set((state) => ({
          projectExpandedByPath: {
            ...state.projectExpandedByPath,
            [projectPath]: !isProjectExpanded(state.projectExpandedByPath, projectPath),
          },
        })),

      forgetProject: (projectPath) =>
        set((state) => {
          if (!(projectPath in state.projectExpandedByPath)) return state
          const { [projectPath]: _removed, ...projectExpandedByPath } = state.projectExpandedByPath
          return { projectExpandedByPath }
        }),

      setSectionOrder: (order) =>
        set((state) => (state.sectionOrder === order ? state : { sectionOrder: order })),

      setChatsHeightPx: (heightPx) =>
        set((state) => {
          const chatsHeightPx = clampChatsHeightPx(heightPx)
          return state.chatsHeightPx === chatsHeightPx ? state : { chatsHeightPx }
        }),

      setPageOrder: (order) =>
        set((state) => {
          // Checked like a stored order, so a caller cannot drop or repeat a page.
          const pageOrder = sanitizePageOrder(order)
          return samePageOrder(state.pageOrder, pageOrder) ? state : { pageOrder }
        }),

      setPagesFolded: (folded) =>
        set((state) => (state.pagesFolded === folded ? state : { pagesFolded: folded })),

      setProjectsFolded: (folded) =>
        set((state) => (state.projectsFolded === folded ? state : { projectsFolded: folded })),

      setChatsFolded: (folded) =>
        set((state) => (state.chatsFolded === folded ? state : { chatsFolded: folded })),

      toggleDetailedRows: (section) =>
        set((state) => ({
          detailedRows: { ...state.detailedRows, [section]: !state.detailedRows[section] },
        })),
    }),
    {
      name: STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(() => debouncedStorage(resolveStorage())),
      partialize: (state) => ({
        sessionSortMode: state.sessionSortMode,
        projectExpandedByPath: state.projectExpandedByPath,
        sectionOrder: state.sectionOrder,
        chatsHeightPx: state.chatsHeightPx,
        pageOrder: state.pageOrder,
        pagesFolded: state.pagesFolded,
        projectsFolded: state.projectsFolded,
        chatsFolded: state.chatsFolded,
        detailedRows: state.detailedRows,
      }),
      /**
       * Validate on read rather than trusting the payload. A hand-edited or half-written
       * entry falls back to defaults instead of putting an impossible sort mode into the
       * UI, and a storage failure never blocks the sidebar from rendering.
       */
      merge: (persisted, current) => ({
        ...current,
        sessionSortMode: sanitizeSortMode(readField(persisted, 'sessionSortMode')),
        projectExpandedByPath: sanitizeExpandedByPath(
          readField(persisted, 'projectExpandedByPath'),
        ),
        sectionOrder: sanitizeSectionOrder(readField(persisted, 'sectionOrder')),
        chatsHeightPx: sanitizeChatsHeightPx(readField(persisted, 'chatsHeightPx')),
        pageOrder: sanitizePageOrder(readField(persisted, 'pageOrder')),
        pagesFolded: sanitizeBoolean(readField(persisted, 'pagesFolded'), false),
        projectsFolded: sanitizeBoolean(readField(persisted, 'projectsFolded'), false),
        chatsFolded: sanitizeBoolean(readField(persisted, 'chatsFolded'), false),
        detailedRows: sanitizeDetailedRows(readField(persisted, 'detailedRows')),
      }),
    },
  ),
)
