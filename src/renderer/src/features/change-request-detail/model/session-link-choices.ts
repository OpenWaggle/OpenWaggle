import type { SessionId } from '@shared/types/brand'
import type { ChangeRequestLinkedSession } from '@shared/types/change-request-linked-sessions'
import type { SessionSummary } from '@shared/types/session'

/* "Link to session…" on the Pull requests page (story 21): which Sessions the picker offers. */

/** One Session the picker lists: linking it, or unlinking it when it already links the request. */
export interface SessionLinkChoice {
  readonly sessionId: SessionId
  readonly title: string
  readonly linked: boolean
}

/**
 * The Sessions of the request's project, newest first, archived ones left out, whose title holds
 * what was typed (any case). A Session that links the request is listed with its link even when
 * the window has not loaded it, so its Unlink is always there; those come last, as the window does
 * not know how new they are.
 */
export function sessionLinkChoices(input: {
  readonly projectPath: string
  readonly sessions: readonly SessionSummary[]
  readonly linked: readonly ChangeRequestLinkedSession[]
  readonly typed: string
}) {
  const { projectPath, sessions, linked } = input
  const linkedIds = new Set(linked.map((session) => String(session.sessionId)))
  const loaded = sessions
    .filter((session) => session.projectPath === projectPath && session.archived !== true)
    .sort((left, right) => right.updatedAt - left.updatedAt)
  const loadedIds = new Set(loaded.map((session) => String(session.id)))
  const choices: SessionLinkChoice[] = [
    ...loaded.map((session) => ({
      sessionId: session.id,
      title: session.title,
      linked: linkedIds.has(String(session.id)),
    })),
    ...linked
      .filter(
        (session) =>
          session.projectPath === projectPath &&
          !session.archived &&
          !loadedIds.has(String(session.sessionId)),
      )
      .map((session) => ({ sessionId: session.sessionId, title: session.title, linked: true })),
  ]
  const typed = input.typed.trim().toLocaleLowerCase()
  if (typed === '') return choices
  return choices.filter((choice) => choice.title.toLocaleLowerCase().includes(typed))
}
