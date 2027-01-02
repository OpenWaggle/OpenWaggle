import { safeDecodeUnknown, Schema } from '@shared/schema'
import { ISSUE_LIST_STATES, ISSUE_LIST_VIEWS } from '@shared/schemas/issue-page'
import type { IssueListView } from '@shared/types/issue-page'
import type { IssueListState } from '@shared/types/issue-tracker'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { type IssueFilterChoice, NO_ISSUE_FILTERS } from '../lib/issue-filters'
import type { IssueSavedView } from './issue-saved-views-store'

interface RemovedIssueSavedView {
  readonly view: IssueSavedView
  readonly index: number
}

/**
 * The Issues tab's list tab, state and filters: leaving the page and coming back keeps them, and
 * so does a restart, in the window's storage beside the saved views.
 */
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

const STORAGE_KEY = 'openwaggle:issues-view:v1'

const storedViewSchema = Schema.Struct({
  view: Schema.Literals(ISSUE_LIST_VIEWS),
  state: Schema.Literals(ISSUE_LIST_STATES),
  filters: Schema.Struct({
    repository: Schema.NullOr(Schema.String),
    host: Schema.NullOr(Schema.String),
    label: Schema.NullOr(Schema.String),
    author: Schema.NullOr(Schema.String),
    assignee: Schema.NullOr(Schema.String),
    search: Schema.NullOr(Schema.String),
  }),
})

/** What a restart keeps: the stored view, state and filters when they still decode. */
function storedView(persisted: unknown) {
  const decoded = safeDecodeUnknown(storedViewSchema, persisted)
  return decoded.success ? decoded.data : null
}

export const useIssuesViewStore = create<IssuesViewState>()(
  persist(
    (set) => ({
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
    }),
    {
      name: STORAGE_KEY,
      version: 1,
      partialize: (state) => ({ view: state.view, state: state.state, filters: state.filters }),
      merge: (persisted, current) => ({ ...current, ...storedView(persisted) }),
    },
  ),
)
