import { create } from 'zustand'
import { NO_FILTERS, type PullRequestFilterChoice } from '../lib/pull-request-filters'
import type { PullRequestListTab } from '../lib/pull-request-list-model'
import type { ChangeRequestSavedView } from './change-request-saved-views-store'

interface RemovedSavedView {
  readonly view: ChangeRequestSavedView
  readonly index: number
}

/**
 * The page's tab and filters for as long as the app runs: leaving the page and coming back keeps
 * them, and a restart starts from every request. A saved view (story 36) sets both at once.
 */
interface PullRequestsViewState {
  readonly tab: PullRequestListTab
  readonly filters: PullRequestFilterChoice
  /** The saved view removed last and its place, which Undo restores; null once undone or dismissed. */
  readonly removedView: RemovedSavedView | null
  readonly setTab: (tab: PullRequestListTab) => void
  readonly setFilter: <K extends keyof PullRequestFilterChoice>(
    key: K,
    value: PullRequestFilterChoice[K],
  ) => void
  readonly clearFilters: () => void
  readonly openView: (tab: PullRequestListTab, filters: PullRequestFilterChoice) => void
  readonly setRemovedView: (removed: RemovedSavedView | null) => void
}

export const usePullRequestsViewStore = create<PullRequestsViewState>()((set) => ({
  tab: 'all',
  filters: NO_FILTERS,
  removedView: null,
  setTab: (tab) => set({ tab }),
  setFilter: (key, value) => set((state) => ({ filters: { ...state.filters, [key]: value } })),
  clearFilters: () => set({ filters: NO_FILTERS }),
  openView: (tab, filters) => set({ tab, filters }),
  setRemovedView: (removedView) => set({ removedView }),
}))
