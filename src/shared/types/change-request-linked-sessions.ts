import type { SessionId } from './brand'

/*
 * The Sessions that link each of a list's requests (issue #702 story 37): the page's rows show
 * them and the detail offers "Open Session". It names Sessions, so only the desktop app reads it.
 */

/** The most request keys one read names. */
export const MAX_LINKED_SESSION_KEYS = 100

export interface ChangeRequestLinkedSession {
  readonly sessionId: SessionId
  readonly title: string
  /** The Session's project, or null for a Chat. */
  readonly projectPath: string | null
  /** The Session has a Change request watch on this request. */
  readonly watching: boolean
  readonly archived: boolean
}

/** `change-requests:linked-sessions`: per key asked, the Sessions that link it, newest link first. */
export interface ChangeRequestLinkedSessions {
  readonly requests: readonly {
    readonly key: string
    readonly sessions: readonly ChangeRequestLinkedSession[]
  }[]
}
