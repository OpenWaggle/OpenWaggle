import { safeDecodeUnknown, Schema } from '@shared/schema'
import { create } from 'zustand'
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware'
import { ISSUE_SAVED_VIEW_NAME_MAX, type IssueSavedViewQuery } from '../lib/issue-saved-views'

const ISSUE_SAVED_VIEWS_KEY = 'openwaggle:issue-saved-views:v1'
export const MAX_ISSUE_SAVED_VIEWS = 30

export interface IssueSavedView {
  readonly id: string
  readonly name: string
  readonly query: IssueSavedViewQuery
}

interface IssueSavedViewsState {
  readonly views: readonly IssueSavedView[]
  readonly save: (name: string, query: IssueSavedViewQuery) => IssueSavedView | null
  readonly rename: (id: string, name: string) => void
  readonly remove: (id: string) => void
  readonly restore: (view: IssueSavedView, index: number) => void
}

function issueSavedViewsStorage() {
  if (typeof window !== 'undefined') return window.localStorage
  const backing = new Map<string, string>()
  const fallback: StateStorage = {
    getItem: (key) => backing.get(key) ?? null,
    setItem: (key, value) => {
      backing.set(key, value)
    },
    removeItem: (key) => {
      backing.delete(key)
    },
  }
  return fallback
}

const storedViewSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  query: Schema.Struct({
    view: Schema.Literals(['assigned', 'authored', 'involved', 'all']),
    state: Schema.Literals(['open', 'closed', 'all']),
    host: Schema.optionalKey(Schema.String),
    filters: Schema.optionalKey(
      Schema.Struct({
        repositories: Schema.optionalKey(Schema.Array(Schema.String)),
        labels: Schema.optionalKey(Schema.Array(Schema.String)),
        author: Schema.optionalKey(Schema.String),
        assignee: Schema.optionalKey(Schema.String),
        search: Schema.optionalKey(Schema.String),
      }),
    ),
  }),
})

function decodeIssueViews(persisted: unknown) {
  if (typeof persisted !== 'object' || persisted === null || !('views' in persisted)) return []
  if (!Array.isArray(persisted.views)) return []
  const valid: IssueSavedView[] = []
  for (const entry of persisted.views) {
    if (valid.length >= MAX_ISSUE_SAVED_VIEWS) break
    const decoded = safeDecodeUnknown(storedViewSchema, entry)
    if (!decoded.success) continue
    const name = normalizeViewName(decoded.data.name)
    if (name === null) continue
    valid.push({ ...decoded.data, name })
  }
  return valid
}

function normalizeViewName(name: string) {
  const cleaned = name.trim().slice(0, ISSUE_SAVED_VIEW_NAME_MAX)
  return cleaned.length > 0 ? cleaned : null
}

export const useIssueSavedViewsStore = create<IssueSavedViewsState>()(
  persist(
    (set, get) => ({
      views: [],
      save: (name, query) => {
        const cleaned = normalizeViewName(name)
        const current = get().views
        if (cleaned === null || current.length >= MAX_ISSUE_SAVED_VIEWS) return null
        const created: IssueSavedView = { id: crypto.randomUUID(), name: cleaned, query }
        set({ views: [...current, created] })
        return created
      },
      rename: (id, name) => {
        const cleaned = normalizeViewName(name)
        if (cleaned === null) return
        set((state) => ({
          views: state.views.map((entry) =>
            entry.id === id ? { ...entry, name: cleaned } : entry,
          ),
        }))
      },
      remove: (id) => set((state) => ({ views: state.views.filter((entry) => entry.id !== id) })),
      restore: (view, index) => {
        const current = get().views
        const exists = current.some((entry) => entry.id === view.id)
        if (exists || current.length >= MAX_ISSUE_SAVED_VIEWS) return
        const clamped = Math.max(0, Math.min(index, current.length))
        const next = [...current]
        next.splice(clamped, 0, view)
        set({ views: next })
      },
    }),
    {
      name: ISSUE_SAVED_VIEWS_KEY,
      version: 1,
      storage: createJSONStorage(issueSavedViewsStorage),
      partialize: (state) => ({ views: state.views }),
      merge: (persisted, current) => ({ ...current, views: decodeIssueViews(persisted) }),
    },
  ),
)

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === null || event.key === ISSUE_SAVED_VIEWS_KEY) {
      void useIssueSavedViewsStore.persist.rehydrate()
    }
  })
}
