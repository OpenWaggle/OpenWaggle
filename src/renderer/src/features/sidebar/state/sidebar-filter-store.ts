import { create } from 'zustand'
import type { SidebarRowState } from '../lib/sidebar-row-state'

/**
 * Sidebar search (ADR 0093, decisions 11 and 12): the text in the Search field and the State chip
 * that limits the search list to one state.
 *
 * The file keeps its old name; nothing in the sidebar filters any more. While a query or a chip
 * is set, one ranked list takes the place of the sections, and Pinned, Projects and Chats always
 * list everything they hold.
 *
 * Deliberately not persisted. A search left over from days ago would open the app on a list the
 * person no longer remembers asking for. Sorting and collapsing rearrange and are safe to
 * remember; this is not. The chips show their counts with no search open, so nothing has to be
 * searched to see that something needs attention.
 */
interface SidebarSearchState {
  /** The State chip whose list is open, or null. */
  readonly activeState: SidebarRowState | null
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
   * The Search row has become the field (ADR 0093). The field also stays while it holds a query or
   * a chip is active, whatever this says, so a search is never open with nowhere to type.
   */
  readonly searchOpen: boolean
  /**
   * A chip opens the search list limited to its state, with the field focused; the same chip
   * again closes the search and brings the sections back (ADR 0093, decision 12).
   */
  readonly toggleState: (state: SidebarRowState) => void
  readonly setQuery: (query: string) => void
  /** Open the field in place of the Search row and focus it. */
  readonly requestFocus: () => void
  /** Put the Search row back. */
  readonly closeSearch: () => void
  /** Drop the query and the chip, which brings the sections back. */
  readonly clear: () => void
}

export const useSidebarFilterStore = create<SidebarSearchState>()((set) => ({
  activeState: null,
  query: '',
  focusRequest: 0,
  searchOpen: false,

  toggleState: (state) =>
    set((current) =>
      current.activeState === state
        ? { activeState: null, query: '', searchOpen: false }
        : { activeState: state, searchOpen: true, focusRequest: current.focusRequest + 1 },
    ),

  setQuery: (query) => set((current) => (current.query === query ? current : { query })),

  requestFocus: () =>
    set((current) => ({ focusRequest: current.focusRequest + 1, searchOpen: true })),

  closeSearch: () => set((current) => (current.searchOpen ? { searchOpen: false } : current)),

  clear: () =>
    set((current) =>
      current.activeState === null && current.query === ''
        ? current
        : { activeState: null, query: '' },
    ),
}))
