import { create } from 'zustand'
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware'
import type { UncheckedFields } from '@shared/types/unchecked-fields'
import { isObjectValue } from '@shared/utils/object-shape'

/** The Hive panel's two views: the tree by parent (#377), or the groups by next actor (issue 380). */
export type HivePanelView = 'tree' | 'by-next-actor'

interface HivePanelViewState {
  readonly view: HivePanelView
  /** Archived Workers shown in place, dimmed, in the tree. */
  readonly showArchived: boolean
  /** Collapsed tree rows, by Session id; every row starts expanded. */
  readonly collapsed: Readonly<Record<string, true>>
  /**
   * The Session whose Running Workers the panel lists (#639), set by its header's
   * `n Workers running`; null shows the whole Hive. Not remembered between launches.
   */
  readonly runningOnlyFor: string | null
  readonly setView: (view: HivePanelView) => void
  readonly setShowArchived: (showArchived: boolean) => void
  readonly setCollapsed: (sessionId: string, collapsed: boolean) => void
  readonly setRunningOnlyFor: (sessionId: string | null) => void
}

/** Collapsed rows remembered; the oldest choice is forgotten first, so the store stays small. */
const MAX_REMEMBERED_COLLAPSED = 500

/** Memory-backed storage so the store is safe to construct without a DOM (tests). */
function resolveStorage() {
  if (typeof window !== 'undefined') {
    const storage: StateStorage = window.localStorage
    return storage
  }
  const memory = new Map<string, string>()
  const storage: StateStorage = {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, value) => {
      memory.set(key, value)
    },
    removeItem: (key) => {
      memory.delete(key)
    },
  }
  return storage
}

/** What the panel remembers between launches. */
type PersistedHivePanelView = Pick<HivePanelViewState, 'view' | 'showArchived' | 'collapsed'>

const DEFAULT_VIEW: PersistedHivePanelView = { view: 'tree', showArchived: false, collapsed: {} }

function rememberedCollapsed(value: unknown) {
  if (!isObjectValue(value)) {
    const readonly: Readonly<Record<string, true>> = {}
    return readonly
  }
  const readonly: Readonly<Record<string, true>> = Object.fromEntries(
    Object.entries(value).flatMap(([id, collapsed]) =>
      collapsed === true ? [[id, true] as const] : [],
    ),
  )
  return readonly
}

/**
 * Reads a version-0 store: a remembered "By state" choice opens "By next actor", the view that
 * replaced it (issue 380). Anything unreadable starts from the defaults.
 */
export function migrateHivePanelView(persisted: unknown) {
  if (!isObjectValue(persisted)) return DEFAULT_VIEW
  const fields: UncheckedFields<PersistedHivePanelView> = persisted
  const result: PersistedHivePanelView = {
    // A version-0 store could also hold the retired 'by-state' view.
    view: fields.view === 'by-state' || fields.view === 'by-next-actor' ? 'by-next-actor' : 'tree',
    showArchived: fields.showArchived === true,
    collapsed: rememberedCollapsed(fields.collapsed),
  }
  return result
}

export const useHivePanelViewStore = create<HivePanelViewState>()(
  persist(
    (set) => ({
      ...DEFAULT_VIEW,
      runningOnlyFor: null,
      setView: (view) => set({ view }),
      setShowArchived: (showArchived) => set({ showArchived }),
      setRunningOnlyFor: (runningOnlyFor) => set({ runningOnlyFor }),
      setCollapsed: (sessionId, collapsed) =>
        set((state) => {
          const { [sessionId]: _removed, ...rest } = state.collapsed
          if (!collapsed) return { collapsed: rest }
          const kept = Object.keys(rest).slice(-(MAX_REMEMBERED_COLLAPSED - 1))
          return {
            collapsed: Object.fromEntries([...kept, sessionId].map((id) => [id, true] as const)),
          }
        }),
    }),
    {
      name: 'openwaggle:hive-panel:v1',
      storage: createJSONStorage(resolveStorage),
      partialize: ({ view, showArchived, collapsed }) => {
        const result: PersistedHivePanelView = {
          view,
          showArchived,
          collapsed,
        }
        return result
      },
      // Version 1 renames the grouped view: "By state" became "By next actor" (issue 380).
      version: 1,
      migrate: (persisted) => migrateHivePanelView(persisted),
    },
  ),
)

/** The Session whose Running Workers the Hive panel lists, or null for the whole Hive (#639). */
export function useHiveRunningOnlyFor() {
  return useHivePanelViewStore((state) => state.runningOnlyFor)
}

/** The Hive panel lists only `sessionId`'s Running Workers, for its header's link (#639). */
export function showHiveRunningOnly(sessionId: string) {
  useHivePanelViewStore.getState().setRunningOnlyFor(sessionId)
}

/** The Hive panel lists the whole Hive: how every way to it but the header's link opens it. */
export function showWholeHive() {
  useHivePanelViewStore.getState().setRunningOnlyFor(null)
}
