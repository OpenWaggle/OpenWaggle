import type { SessionId } from '@shared/types/brand'
import { create } from 'zustand'
import type { SidebarChangeRequestHost } from '@/features/change-request-links/model'
import type { SessionChangeRequestRow } from '@/queries/linked-change-request-view'

/** Where the reader (`SidebarChangeRequestReader`) saves the Sessions each read found linked. */
export const SIDEBAR_LINKED_SESSIONS_KEY = 'openwaggle:sidebar-linked-sessions:v1'

/**
 * The Sessions that had a glyph when the last read landed, one id per line, as the main window
 * saved them; a pop-out reads them too and never writes them. No storage (a test without a DOM)
 * reads as none.
 */
function savedLinkedSessions() {
  try {
    return new Set((localStorage.getItem(SIDEBAR_LINKED_SESSIONS_KEY) ?? '').split('\n'))
  } catch {
    return new Set<string>()
  }
}

/**
 * The listed Sessions' change request glyphs (glossary: Linked change request), by Session id.
 *
 * The read lives with the glyphs in the Session Summary's components entry
 * (`SidebarChangeRequestReader`, loaded by `Sidebar`), so the pull request queries, icons and hover
 * card cost the first load nothing. Each row selects only its own entry. Until the read lands,
 * there are no rows; `linked` names the Sessions that had one when the last read landed, so
 * their rows keep the glyph's place from the first paint and do not move when it arrives.
 */
interface SidebarChangeRequestState {
  readonly rows: ReadonlyMap<SessionId, SessionChangeRequestRow>
  readonly host: SidebarChangeRequestHost | null
  /** Null once a read landed: the rows say it then. */
  readonly linked: ReadonlySet<string> | null
  readonly setRows: (
    rows: ReadonlyMap<SessionId, SessionChangeRequestRow>,
    host: SidebarChangeRequestHost,
  ) => void
}

export const useSidebarChangeRequestStore = create<SidebarChangeRequestState>((set) => ({
  rows: new Map(),
  host: null,
  linked: savedLinkedSessions(),
  setRows: (rows, host) => set({ rows, host, linked: null }),
}))
