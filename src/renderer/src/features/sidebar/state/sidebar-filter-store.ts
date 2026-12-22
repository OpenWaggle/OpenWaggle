import { create } from 'zustand'

/**
 * Sidebar search (ADR 0093, decision 11): the text in the Search field.
 *
 * The file keeps its old name; nothing in the sidebar filters any more. While a query is set, one
 * ranked list takes the place of the sections, and Pinned, Projects and Chats always list
 * everything they hold. The State chips that also opened this list were removed (ADR 0093,
 * amended 2026-12-22).
 *
 * Deliberately not persisted. A search left over from days ago would open the app on a list the
 * person no longer remembers asking for. Sorting and collapsing rearrange and are safe to
 * remember; this is not.
 */
interface SidebarSearchState {
  /** The text typed in the Search field, matched against titles and project names. */
  readonly query: string
  /**
   * Bumped when something asks for the Search field to take focus.
   *
   * A counter rather than a boolean, so a second request while the field is already focused still
   * registers, and so the field never has to reset a flag it did not set.
   */
  readonly focusRequest: number
  /**
   * The Search row has become the field (ADR 0093). The field also stays while it holds a query,
   * whatever this says, so a search is never open with nowhere to type.
   */
  readonly searchOpen: boolean
  readonly setQuery: (query: string) => void
  /** Open the field in place of the Search row and focus it. */
  readonly requestFocus: () => void
  /** Put the Search row back. */
  readonly closeSearch: () => void
  /** Drop the query, which brings the sections back. */
  readonly clear: () => void
}

export const useSidebarFilterStore = create<SidebarSearchState>()((set) => ({
  query: '',
  focusRequest: 0,
  searchOpen: false,

  setQuery: (query) => set((current) => (current.query === query ? current : { query })),

  requestFocus: () =>
    set((current) => ({ focusRequest: current.focusRequest + 1, searchOpen: true })),

  closeSearch: () => set((current) => (current.searchOpen ? { searchOpen: false } : current)),

  clear: () => set((current) => (current.query === '' ? current : { query: '' })),
}))
