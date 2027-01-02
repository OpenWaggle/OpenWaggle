import type { SessionId } from '@shared/types/brand'
import type {
  ChangeRequestWatch,
  ChangeRequestWatchStarter,
  ChangeRequestWatchUntil,
  IssueWatch,
} from '@shared/types/change-request-watch'
import type { LinkedChangeRequestIdentity } from '@shared/types/linked-change-request'
import * as Context from 'effect/Context'
import type * as Effect from 'effect/Effect'
import type { SessionControlRepositoryError } from '../errors'

/**
 * What a watch follows: a Linked change request (`session_change_request_watches`) or a Linked
 * issue (`session_issue_watches`). One poller serves both; each kind keeps its own table, since a
 * watch goes with the link it belongs to.
 */
export type WatchTargetKind = 'change-request' | 'issue'

/** Where a watch is kept: its Session, its link's key and the kind of link. */
export interface WatchAddress {
  readonly sessionId: SessionId
  readonly key: string
  readonly kind: WatchTargetKind
}

/** A watch as the Host keeps it: its summary, where it got to, and its request or issue. */
export interface StoredChangeRequestWatch {
  readonly kind: WatchTargetKind
  readonly sessionId: SessionId
  readonly key: string
  /**
   * An issue's identity reads as a request's: the tracker is the provider, which a watch accepts
   * for GitHub, GitLab and TanStack Source only.
   */
  readonly identity: LinkedChangeRequestIdentity
  /** The request's or issue's title from its link's snapshot, for the wake's transcript row. */
  readonly title: string | null
  /** An issue's watch reads as `until: 'closed'` with no checks running. */
  readonly watch: ChangeRequestWatch
  /** Read and written only by the watch's own code (`domain/change-request-watch/`). */
  readonly stateJson: string | null
  readonly pendingJson: string | null
  /** Why the watch stops once its pending message is delivered; null while it keeps watching. */
  readonly ending: string | null
  readonly commentOnlyWakes: number
  readonly failedReads: number
  readonly nextReadAt: number
  /** The idempotency key of a wake being started, until it is recorded. */
  readonly deliveringKey: string | null
  readonly sessionArchived: boolean
}

export interface ChangeRequestWatchUpsertOutcome {
  readonly status: 'started' | 'updated' | 'unchanged'
  readonly watch: ChangeRequestWatch
}

export interface IssueWatchUpsertOutcome {
  readonly status: 'started' | 'unchanged'
  readonly watch: IssueWatch
}

/** What one read of the request made of a watch. */
export interface ChangeRequestWatchReadProgress {
  readonly stateJson: string | null
  readonly pendingJson: string | null
  readonly ending: string | null
  readonly checksRunning: boolean
  readonly failedReads: number
  readonly nextReadAt: number
  readonly now: number
}

/** Whether a Session can take a wake now, and whom its latest Run acted for. */
export interface ChangeRequestWatchSessionActivity {
  readonly archived: boolean
  readonly activeRunId: string | null
  readonly followUpCount: number
  readonly piSessionFile: string | null
  readonly latestRun: {
    readonly id: string
    readonly callerId: string | null
    readonly runAuthorizationOverride: string | null
  } | null
}

export interface ChangeRequestWatchRepositoryShape {
  /** Starts a watch on a linked request, or changes the end condition of the one it has. */
  readonly upsert: (input: {
    readonly sessionId: SessionId
    readonly key: string
    readonly until: ChangeRequestWatchUntil
    readonly startedBy: ChangeRequestWatchStarter
    readonly now: number
  }) => Effect.Effect<ChangeRequestWatchUpsertOutcome | null, SessionControlRepositoryError>
  /** Starts a watch on a linked issue; the same one again changes nothing. */
  readonly upsertIssue: (input: {
    readonly sessionId: SessionId
    readonly key: string
    readonly startedBy: ChangeRequestWatchStarter
    readonly now: number
  }) => Effect.Effect<IssueWatchUpsertOutcome | null, SessionControlRepositoryError>
  readonly remove: (input: WatchAddress) => Effect.Effect<boolean, SessionControlRepositoryError>
  readonly listForSession: (
    sessionId: SessionId,
  ) => Effect.Effect<readonly StoredChangeRequestWatch[], SessionControlRepositoryError>
  /**
   * The watches with work: a read due at `now`, a message to deliver, a wake to record or an end
   * to finish. Each request's watches come together, so one read serves all of them.
   */
  readonly listWorking: (
    now: number,
  ) => Effect.Effect<readonly StoredChangeRequestWatch[], SessionControlRepositoryError>
  /**
   * Every watch that still reads (not ending, its Session not archived), whatever its next read:
   * the requests whose live events the poller holds open, and those an event may read at once.
   */
  readonly listReading: () => Effect.Effect<
    readonly StoredChangeRequestWatch[],
    SessionControlRepositoryError
  >
  /**
   * Records a read; answers whether the watch's summary changed (checks started or stopped, or,
   * for an issue, it was read for the first time).
   */
  readonly saveRead: (
    address: WatchAddress,
    progress: ChangeRequestWatchReadProgress,
  ) => Effect.Effect<boolean, SessionControlRepositoryError>
  /** Notes a wake about to start, and names its watch for the Run's transcript row. */
  readonly beginDelivery: (input: {
    readonly sessionId: SessionId
    readonly key: string
    readonly kind: WatchTargetKind
    readonly idempotencyKey: string
    readonly originJson: string
    readonly now: number
  }) => Effect.Effect<void, SessionControlRepositoryError>
  /** Records the caller a wake's start request is sent as, before it is sent. */
  readonly recordWakeCaller: (input: {
    readonly idempotencyKey: string
    readonly callerId: string
  }) => Effect.Effect<void, SessionControlRepositoryError>
  /**
   * Records how a wake went. A started one clears what it delivered, keeps the watch's counts of
   * wakes (`commentOnlyWakes`, and the count of failed checks in `stateJson`) and, when the watch
   * ends with it, removes the watch; one that did not start keeps the pending changes for the next
   * try and changes no count.
   */
  readonly finishDelivery: (input: {
    readonly sessionId: SessionId
    readonly key: string
    readonly kind: WatchTargetKind
    readonly idempotencyKey: string
    readonly started: boolean
    readonly commentOnlyWakes: number
    readonly stateJson: string | null
    readonly ends: boolean
    readonly now: number
  }) => Effect.Effect<void, SessionControlRepositoryError>
  /**
   * Whether a Run with this idempotency key, sent as the wake's recorded caller, exists in the
   * Session: the wake was delivered.
   */
  readonly wakeStarted: (input: {
    readonly sessionId: SessionId
    readonly idempotencyKey: string
  }) => Effect.Effect<boolean, SessionControlRepositoryError>
  readonly sessionActivity: (
    sessionId: SessionId,
  ) => Effect.Effect<ChangeRequestWatchSessionActivity | null, SessionControlRepositoryError>
}

export class ChangeRequestWatchRepository extends Context.Service<
  ChangeRequestWatchRepository,
  ChangeRequestWatchRepositoryShape
>()('@openwaggle/ChangeRequestWatchRepository') {}
