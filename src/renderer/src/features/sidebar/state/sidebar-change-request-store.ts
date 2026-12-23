import type { SessionId } from '@shared/types/brand'
import { create } from 'zustand'
import type { SidebarChangeRequestHost } from '@/features/change-request-links/model'
import type { SessionChangeRequestRow } from '@/queries/linked-change-request-view'

/**
 * The listed Sessions' change request glyphs (glossary: Linked change request), by Session id.
 *
 * The read lives with the glyphs in the Session Summary's components entry
 * (`SidebarChangeRequestReader`, loaded by `Sidebar`), so the pull request queries, icons and hover
 * card cost the first load nothing. Each row selects only its own entry. Until the read lands,
 * there are no rows.
 */
interface SidebarChangeRequestState {
  readonly rows: ReadonlyMap<SessionId, SessionChangeRequestRow>
  readonly host: SidebarChangeRequestHost | null
  readonly setRows: (
    rows: ReadonlyMap<SessionId, SessionChangeRequestRow>,
    host: SidebarChangeRequestHost,
  ) => void
}

export const useSidebarChangeRequestStore = create<SidebarChangeRequestState>((set) => ({
  rows: new Map(),
  host: null,
  setRows: (rows, host) => set({ rows, host }),
}))
