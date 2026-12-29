import type { SessionId } from '@shared/types/brand'
import type { SessionLinkedIssueSummary } from '@shared/types/linked-issue'
import type { SessionChangeRequestRow } from '@/queries/linked-change-request-view'

/** What a sidebar row gives its change request and issue glyph. */
export interface SessionChangeRequestGlyphProps {
  readonly row: SessionChangeRequestRow | null
  readonly issueRow?: SessionLinkedIssueSummary | null
  /** Detailed rows: the glyph, number and state on line two; one-line rows: the glyph alone. */
  readonly detailed: boolean
  readonly projectPath: string | null
}

/** What the glyph's hover card does with a request, built by the sidebar's read (`SidebarChangeRequestReader`). */
export interface SidebarChangeRequestHost {
  /** Selects the Session with the request open in the Change request inspector. */
  readonly openInApp: (sessionId: SessionId, url: string) => Promise<unknown>
  /** Copies the request's address, with the toast the Summary's "Copy link" shows. */
  readonly copyLink: (url: string) => void
  readonly showError: (message: string) => void
}
