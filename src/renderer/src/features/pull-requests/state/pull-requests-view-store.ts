import type { ChangeRequestListQuery } from '@shared/types/change-request-page'
import { create } from 'zustand'
import type { PullRequestListTab } from '../lib/pull-request-list-model'

/** Story 36's filters, as the Host's list takes them; an absent one keeps every request. */
export type PullRequestFilters = ChangeRequestListQuery['filters']

/**
 * The page's tab and filters for as long as the app runs: leaving the page and coming back keeps
 * them, and a restart starts from every request. A saved view (story 36) will set both at once.
 */
interface PullRequestsViewState {
  readonly tab: PullRequestListTab
  readonly filters: PullRequestFilters
  readonly setTab: (tab: PullRequestListTab) => void
  readonly setFilters: (filters: PullRequestFilters) => void
}

export const usePullRequestsViewStore = create<PullRequestsViewState>()((set) => ({
  tab: 'all',
  filters: {},
  setTab: (tab) => set({ tab }),
  setFilters: (filters) => set({ filters }),
}))
