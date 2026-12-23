import type { SessionId } from '@shared/types/brand'
import { create } from 'zustand'
import type { SessionChangeRequestRow } from '@/queries/linked-change-request-view'

/** What a row gives its change request glyph. */
export interface SessionChangeRequestGlyphProps {
  readonly row: SessionChangeRequestRow
  /** Detailed rows: the glyph, number and state on line two; one-line rows: the glyph alone. */
  readonly detailed: boolean
  readonly projectPath: string | null
}

/**
 * What the lazy card asks of the first load, handed over at run time: a chunk loaded on demand
 * that imported these modules itself would split each into a chunk of its own on the first load
 * (performance.md).
 */
export interface SidebarChangeRequestHost {
  /** Selects the Session with the request open in the Change request inspector. */
  readonly openInApp: (sessionId: SessionId, url: string) => Promise<unknown>
  readonly showError: (message: string) => void
}

/**
 * The listed Sessions' change request glyphs (glossary: Linked change request), by Session id.
 *
 * The read lives in the lazy chunk that also draws the glyphs (`SessionChangeRequestGlyph`, loaded
 * by `Sidebar`), so the pull request queries, icons and hover card cost the first load nothing.
 * Each row selects only its own entry. Until the chunk has read, there are no rows.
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
