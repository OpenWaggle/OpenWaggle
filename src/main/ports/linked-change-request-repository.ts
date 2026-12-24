import type { SessionId } from '@shared/types/brand'
import type {
  LinkedChangeRequest,
  LinkedChangeRequestIdentity,
  LinkedChangeRequestSnapshot,
  LinkedChangeRequestSource,
} from '@shared/types/linked-change-request'
import * as Context from 'effect/Context'
import type * as Effect from 'effect/Effect'
import type { SessionControlRepositoryError } from '../errors'

/** What a source knows of a request when it links it, merged into the link's snapshot. */
export interface LinkedChangeRequestSnapshotPatch {
  readonly title?: string
  readonly state?: NonNullable<LinkedChangeRequestSnapshot['state']>
  readonly headRef?: string
  readonly baseRef?: string
}

export interface LinkedChangeRequestUpsert {
  readonly sessionId: SessionId
  readonly identity: LinkedChangeRequestIdentity
  readonly source: LinkedChangeRequestSource
  readonly now: number
  readonly snapshot?: LinkedChangeRequestSnapshotPatch
}

/**
 * What an upsert did. `changed` says whether windows must read the Session's links again: a new
 * link, a restored one, or a snapshot the source's knowledge changed.
 */
export type LinkedChangeRequestUpsertOutcome =
  | { readonly status: 'linked'; readonly link: LinkedChangeRequest; readonly changed: boolean }
  | { readonly status: 'dismissed' }
  | { readonly status: 'limit-reached' }
  | { readonly status: 'session-not-found' }

/** One Session that links a request, as the Pull requests page's rows name it (story 37). */
export interface ChangeRequestLinkingSession {
  readonly key: string
  readonly sessionId: SessionId
  readonly title: string
  readonly projectPath: string | null
  readonly archived: boolean
  readonly watching: boolean
}

export interface LinkedChangeRequestRepositoryShape {
  /**
   * Links a request to a Session, or keeps the link it has. A link the person dismissed stays
   * dismissed for a `branch` source and is restored for any other. A new link is refused once the
   * Session holds the cap of links.
   */
  readonly upsert: (
    input: LinkedChangeRequestUpsert,
  ) => Effect.Effect<LinkedChangeRequestUpsertOutcome, SessionControlRepositoryError>
  /** Dismisses a link, so no branch lookup brings it back. */
  readonly dismiss: (input: {
    readonly sessionId: SessionId
    readonly key: string
    readonly now: number
  }) => Effect.Effect<boolean, SessionControlRepositoryError>
  /** The Session's links that are not dismissed, oldest first. */
  readonly listForSession: (
    sessionId: SessionId,
  ) => Effect.Effect<readonly LinkedChangeRequest[], SessionControlRepositoryError>
  /**
   * The links of the named Sessions, ordered by Session id, in one query. With null, the links of
   * the `LINKED_CHANGE_REQUEST_SUMMARY_MAX_SESSIONS + 1` most recently updated Sessions that have
   * any, most recent first, so the caller can tell that more Sessions have links.
   */
  readonly listForSessions: (
    sessionIds: readonly SessionId[] | null,
  ) => Effect.Effect<readonly LinkedChangeRequest[], SessionControlRepositoryError>
  /** Writes a snapshot to every link of the request; answers the Sessions whose links changed. */
  readonly updateSnapshot: (input: {
    readonly key: string
    readonly snapshot: LinkedChangeRequestSnapshot
  }) => Effect.Effect<readonly SessionId[], SessionControlRepositoryError>
  /** The Sessions whose links name each of `keys` and are not dismissed, newest link first. */
  readonly sessionsLinking: (
    keys: readonly string[],
  ) => Effect.Effect<readonly ChangeRequestLinkingSession[], SessionControlRepositoryError>
  /**
   * The Sessions that work in their own managed worktree at `workingPath`. A shared checkout is not
   * one Session's: any Session, or the person, can switch its branch at any time.
   */
  readonly sessionsInWorktree: (
    workingPath: string,
  ) => Effect.Effect<readonly SessionId[], SessionControlRepositoryError>
}

export class LinkedChangeRequestRepository extends Context.Service<
  LinkedChangeRequestRepository,
  LinkedChangeRequestRepositoryShape
>()('@openwaggle/LinkedChangeRequestRepository') {}
