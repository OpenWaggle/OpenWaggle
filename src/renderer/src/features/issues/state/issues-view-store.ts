import type { IssueListView } from '@shared/types/issue-page'
import type { IssueListState } from '@shared/types/issue-tracker'
import { create } from 'zustand'
import { type IssueFilterChoice, NO_ISSUE_FILTERS } from '../lib/issue-filters'
import type { IssueSavedView } from './issue-saved-views-store'

interface RemovedIssueSavedView {
  readonly view: IssueSavedView
  readonly index: number
}

interface IssuesViewState {
  readonly view: IssueListView
  readonly state: IssueListState
  readonly filters: IssueFilterChoice
  readonly removedView: RemovedIssueSavedView | null
  readonly setView: (view: IssueListView) => void
  readonly setState: (state: IssueListState) => void
  readonly setFilter: <K extends keyof IssueFilterChoice>(
    key: K,
    value: IssueFilterChoice[K],
  ) => void
  readonly clearFilters: () => void
  readonly openSavedView: (
    view: IssueListView,
    state: IssueListState,
    filters: IssueFilterChoice,
  ) => void
  readonly setRemovedView: (removed: RemovedIssueSavedView | null) => void
}

export const useIssuesViewStore = create<IssuesViewState>()((set) => ({
  view: 'assigned',
  state: 'open',
  filters: NO_ISSUE_FILTERS,
  removedView: null,
  setView: (view) => set({ view }),
  setState: (state) => set({ state }),
  setFilter: (key, value) => set((prev) => ({ filters: { ...prev.filters, [key]: value } })),
  clearFilters: () => set({ filters: NO_ISSUE_FILTERS }),
  openSavedView: (view, state, filters) => set({ view, state, filters }),
  setRemovedView: (removedView) => set({ removedView }),
}))
