import { safeDecodeUnknown, Schema } from '@shared/schema'
import { CHANGE_REQUEST_LIST_CHECKS } from '@shared/schemas/change-request-page'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { NO_FILTERS, type PullRequestFilterChoice } from '../lib/pull-request-filters'
import { PULL_REQUEST_LIST_TABS, type PullRequestListTab } from '../lib/pull-request-list-model'
import type { ChangeRequestSavedView } from './change-request-saved-views-store'

interface RemovedSavedView {
  readonly view: ChangeRequestSavedView
  readonly index: number
}

/**
 * The Pull requests tab's list tab and filters: leaving the page and coming back keeps them, and
 * so does a restart, in the window's storage beside the saved views. A saved view (story 36) sets
 * both at once.
 */
interface PullRequestsViewState {
  readonly tab: PullRequestListTab
  readonly filters: PullRequestFilterChoice
  /**
   * The text typed in the list's search box, which narrows the rows as it is typed. Kept while the
   * page is open (the other tab shows meanwhile), not across a restart.
   */
  readonly search: string
  /** The saved view removed last and its place, which Undo restores; null once undone or dismissed. */
  readonly removedView: RemovedSavedView | null
  readonly setTab: (tab: PullRequestListTab) => void
  readonly setFilter: <K extends keyof PullRequestFilterChoice>(
    key: K,
    value: PullRequestFilterChoice[K],
  ) => void
  readonly clearFilters: () => void
  readonly setSearch: (search: string) => void
  readonly openView: (tab: PullRequestListTab, filters: PullRequestFilterChoice) => void
  readonly setRemovedView: (removed: RemovedSavedView | null) => void
}

const STORAGE_KEY = 'openwaggle:pull-requests-view:v1'

const storedViewSchema = Schema.Struct({
  tab: Schema.Literals(PULL_REQUEST_LIST_TABS),
  filters: Schema.Struct({
    project: Schema.NullOr(Schema.String),
    host: Schema.NullOr(Schema.String),
    checks: Schema.NullOr(Schema.Literals(CHANGE_REQUEST_LIST_CHECKS)),
    draft: Schema.NullOr(Schema.Boolean),
    label: Schema.NullOr(Schema.String),
    author: Schema.NullOr(Schema.String),
  }),
})

/** What a restart keeps: the stored tab and filters when they still decode, else the defaults. */
function storedView(persisted: unknown) {
  const decoded = safeDecodeUnknown(storedViewSchema, persisted)
  return decoded.success ? decoded.data : null
}

export const usePullRequestsViewStore = create<PullRequestsViewState>()(
  persist(
    (set) => ({
      tab: 'review-requested',
      filters: NO_FILTERS,
      search: '',
      removedView: null,
      setTab: (tab) => set({ tab }),
      setFilter: (key, value) => set((state) => ({ filters: { ...state.filters, [key]: value } })),
      clearFilters: () => set({ filters: NO_FILTERS }),
      setSearch: (search) => set({ search }),
      openView: (tab, filters) => set({ tab, filters }),
      setRemovedView: (removedView) => set({ removedView }),
    }),
    {
      name: STORAGE_KEY,
      version: 1,
      partialize: (state) => ({ tab: state.tab, filters: state.filters }),
      merge: (persisted, current) => ({ ...current, ...storedView(persisted) }),
    },
  ),
)
