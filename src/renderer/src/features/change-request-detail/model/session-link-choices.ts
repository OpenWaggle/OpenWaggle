import type { SessionId } from '@shared/types/brand'
import type { ChangeRequestLinkedSession } from '@shared/types/change-request-linked-sessions'

/* "Link to session…" on the Pull requests page (story 21): which Sessions the picker offers. */

/** A Session the Host found for the picker, in the Host's order (newest first). */
export interface FoundSession {
  readonly sessionId: SessionId
  readonly title: string
  readonly projectPath: string | null
  readonly archived: boolean
}

/** One Session the picker lists: linking it, or unlinking it when it already links the request. */
export interface SessionLinkChoice {
  readonly sessionId: SessionId
  readonly title: string
  readonly linked: boolean
  /** Read from the Host's pages; false for a linked Session listed last because they lack it. */
  readonly fromHost: boolean
}

/**
 * The Sessions the Host found for the request's project and the typed text, in the Host's order,
 * archived ones left out. A Session that links the request comes last when the pages read so far
 * do not hold it, as long as its title holds what was typed (any case), so its Unlink is always
 * there; a later page that holds it puts it back in its place.
 */
export function sessionLinkChoices(input: {
  readonly projectPath: string
  readonly found: readonly FoundSession[]
  readonly linked: readonly ChangeRequestLinkedSession[]
  readonly typed: string
}) {
  const { projectPath, linked } = input
  const linkedIds = new Set(linked.map((session) => String(session.sessionId)))
  const seen = new Set<string>()
  const found = input.found.filter((session) => {
    const id = String(session.sessionId)
    if (session.projectPath !== projectPath || session.archived || seen.has(id)) return false
    seen.add(id)
    return true
  })
  const typed = input.typed.trim().toLocaleLowerCase()
  const choices: SessionLinkChoice[] = [
    ...found.map((session) => ({
      sessionId: session.sessionId,
      title: session.title,
      linked: linkedIds.has(String(session.sessionId)),
      fromHost: true,
    })),
    ...linked
      .filter(
        (session) =>
          session.projectPath === projectPath &&
          !session.archived &&
          !seen.has(String(session.sessionId)) &&
          session.title.toLocaleLowerCase().includes(typed),
      )
      .map((session) => ({
        sessionId: session.sessionId,
        title: session.title,
        linked: true,
        fromHost: false,
      })),
  ]
  return choices
}
