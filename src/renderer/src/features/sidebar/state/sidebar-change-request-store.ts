import type { SessionId } from '@shared/types/brand'
import type { SessionLinkedIssueSummary } from '@shared/types/linked-issue'
import type { SessionSummary } from '@shared/types/session'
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
  readonly issueRows: ReadonlyMap<SessionId, SessionLinkedIssueSummary>
  readonly host: SidebarChangeRequestHost | null
  /** Null once a read landed: the rows say it then. */
  readonly linked: ReadonlySet<string> | null
  /**
   * The command palette's query while it shows one (#702). The sidebar runs its Host Session
   * search for it (`usePaletteHostSearch`), reads the requests of the Sessions found, and lists
   * them in `paletteFound`, where the palette finds them by those requests. The search and the read
   * stay with the sidebar, so the palette's chunk imports neither.
   */
  readonly paletteQuery: string
  readonly paletteFound: readonly SessionSummary[]
  readonly setPaletteQuery: (query: string) => void
  readonly setPaletteFound: (sessions: readonly SessionSummary[]) => void
  readonly setRows: (
    rows: ReadonlyMap<SessionId, SessionChangeRequestRow>,
    host: SidebarChangeRequestHost,
  ) => void
  readonly setIssueRows: (issueRows: ReadonlyMap<SessionId, SessionLinkedIssueSummary>) => void
}

function sameSessions(left: readonly SessionSummary[], right: readonly SessionSummary[]) {
  return left.length === right.length && left.every((session, at) => session.id === right[at]?.id)
}

export function hasSessionLinkedRow(state: SidebarChangeRequestState, sessionId: SessionId) {
  return (
    state.rows.has(sessionId) ||
    state.issueRows.has(sessionId) ||
    state.linked?.has(sessionId) === true
  )
}

export const useSidebarChangeRequestStore = create<SidebarChangeRequestState>((set) => ({
  rows: new Map(),
  issueRows: new Map(),
  host: null,
  linked: savedLinkedSessions(),
  paletteQuery: '',
  paletteFound: [],
  setRows: (rows, host) => set({ rows, host, linked: null }),
  setIssueRows: (issueRows) => set({ issueRows }),
  setPaletteQuery: (paletteQuery) => set({ paletteQuery }),
  setPaletteFound: (paletteFound) =>
    set((state) => (sameSessions(state.paletteFound, paletteFound) ? state : { paletteFound })),
}))
