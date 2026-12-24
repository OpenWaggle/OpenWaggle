import { create } from 'zustand'
import { NO_FILTERS, type PullRequestFilterChoice } from '../lib/pull-request-filters'
import type { PullRequestListTab } from '../lib/pull-request-list-model'

/**
 * The page's tab and filters for as long as the app runs: leaving the page and coming back keeps
 * them, and a restart starts from every request. A saved view (story 36) will set both at once.
 */
interface PullRequestsViewState {
  readonly tab: PullRequestListTab
  readonly filters: PullRequestFilterChoice
  readonly setTab: (tab: PullRequestListTab) => void
  readonly setFilter: <K extends keyof PullRequestFilterChoice>(
    key: K,
    value: PullRequestFilterChoice[K],
  ) => void
  readonly clearFilters: () => void
}

export const usePullRequestsViewStore = create<PullRequestsViewState>()((set) => ({
  tab: 'all',
  filters: NO_FILTERS,
  setTab: (tab) => set({ tab }),
  setFilter: (key, value) => set((state) => ({ filters: { ...state.filters, [key]: value } })),
  clearFilters: () => set({ filters: NO_FILTERS }),
}))
