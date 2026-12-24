import { safeDecodeUnknown, Schema } from '@shared/schema'
import { changeRequestListQuerySchema } from '@shared/schemas/change-request-page'
import type { ChangeRequestListQuery } from '@shared/types/change-request-page'
import { create } from 'zustand'
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware'

/*
 * Saved views of the Pull requests page (issue #702 story 36): named list presets (view, state,
 * filters) the person keeps on this machine, beside the Sidebar's own arrangement in the window's
 * storage. They name no Session and no secret, so the Host does not keep them. A stored view that
 * no longer decodes (a filter removed in a later version) is dropped on load. Every window of the
 * app shares that storage, and each takes the views another writes.
 */

const STORAGE_KEY = 'openwaggle:change-request-saved-views:v1'
/** The most views a person keeps; the page refuses a new one past it. */
export const MAX_CHANGE_REQUEST_SAVED_VIEWS = 30
const MAX_NAME_LENGTH = 80

/** What a saved view keeps of a list query: never a page cursor or a row limit. */
export type ChangeRequestSavedViewQuery = Omit<ChangeRequestListQuery, 'page' | 'limit'>

export interface ChangeRequestSavedView {
  readonly id: string
  readonly name: string
  readonly query: ChangeRequestSavedViewQuery
}

interface SavedViewsState {
  /** In the person's order, newest saved last. */
  readonly views: readonly ChangeRequestSavedView[]
  /** Saves `query` as `name` and answers the new view, or null past the limit or for no name. */
  readonly save: (name: string, query: ChangeRequestSavedViewQuery) => ChangeRequestSavedView | null
  readonly rename: (id: string, name: string) => void
  readonly remove: (id: string) => void
  /** Puts a removed view back where it was (Undo); nothing when it is back already or no room. */
  readonly restore: (view: ChangeRequestSavedView, index: number) => void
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

const storedViewSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  query: changeRequestListQuerySchema,
})

/** The stored views that still decode, the rest dropped. */
function storedViews(persisted: unknown) {
  const raw =
    typeof persisted === 'object' && persisted !== null && 'views' in persisted
      ? persisted.views
      : []
  if (!Array.isArray(raw)) return []
  return raw.flatMap((entry: unknown) => {
    const decoded = safeDecodeUnknown(storedViewSchema, entry)
    if (!decoded.success) return []
    const { page: _page, limit: _limit, ...query } = decoded.data.query
    const view: ChangeRequestSavedView = { ...decoded.data, query }
    return [view]
  })
}

function cleanName(name: string) {
  const trimmed = name.trim().slice(0, MAX_NAME_LENGTH)
  return trimmed.length === 0 ? null : trimmed
}

export const useChangeRequestSavedViewsStore = create<SavedViewsState>()(
  persist(
    (set, get) => ({
      views: [],
      save: (name, query) => {
        const named = cleanName(name)
        if (named === null || get().views.length >= MAX_CHANGE_REQUEST_SAVED_VIEWS) return null
        const view: ChangeRequestSavedView = { id: crypto.randomUUID(), name: named, query }
        set({ views: [...get().views, view] })
        return view
      },
      rename: (id, name) => {
        const named = cleanName(name)
        if (named === null) return
        set({
          views: get().views.map((view) => (view.id === id ? { ...view, name: named } : view)),
        })
      },
      remove: (id) => set({ views: get().views.filter((view) => view.id !== id) }),
      restore: (view, index) => {
        const { views } = get()
        if (views.length >= MAX_CHANGE_REQUEST_SAVED_VIEWS) return
        if (views.some((entry) => entry.id === view.id)) return
        set({ views: [...views.slice(0, index), view, ...views.slice(index)] })
      },
    }),
    {
      name: STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(resolveStorage),
      partialize: (state) => ({ views: state.views }),
      merge: (persisted, current) => ({ ...current, views: storedViews(persisted) }),
    },
  ),
)

// zustand's `persist` hears no other window: take another window's write, so the views it saved,
// renamed or removed show here and the next write here keeps them.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== null && event.key !== STORAGE_KEY) return
    void useChangeRequestSavedViewsStore.persist.rehydrate()
  })
}
