import type { SessionId } from '@shared/types/brand'

interface SessionRow {
  readonly id: SessionId
}

/** The sidebar's sections, as rendered. */
interface VisibleSections {
  readonly pinnedRows: readonly { readonly session: SessionRow }[]
  readonly sessionGroups: {
    readonly chats: readonly SessionRow[]
    readonly projects: readonly { readonly sessions: readonly SessionRow[] }[]
  }
}

/**
 * The rendered section that holds a session, in display order: the Pinned rows when it is pinned,
 * otherwise Chats or its project group. A neighbour is picked inside that section so removing a
 * session never jumps the reader into another project.
 */
export function visibleSectionSessionIds(sections: VisibleSections, sessionId: SessionId) {
  const { chats, projects } = sections.sessionGroups
  const candidates = [
    sections.pinnedRows.map((row) => row.session.id),
    chats.map((session) => session.id),
    ...projects.map((group) => group.sessions.map((session) => session.id)),
  ]
  return candidates.find((ids) => ids.includes(sessionId)) ?? []
}
