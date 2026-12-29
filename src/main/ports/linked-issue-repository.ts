import type { SessionId } from '@shared/types/brand'
import type { IssueLinkedSession } from '@shared/types/issue-page'
import type {
  LinkedIssue,
  LinkedIssueIdentity,
  LinkedIssueSnapshot,
  LinkedIssueSource,
} from '@shared/types/linked-issue'
import * as Context from 'effect/Context'
import type * as Effect from 'effect/Effect'
import type { SessionControlRepositoryError } from '../errors'

export type LinkedIssueSnapshotPatch = Partial<Omit<LinkedIssueSnapshot, 'readAt'>>

export interface LinkedIssueUpsert {
  readonly sessionId: SessionId
  readonly identity: LinkedIssueIdentity
  readonly source: LinkedIssueSource
  readonly now: number
  readonly snapshot?: LinkedIssueSnapshotPatch
}

export type LinkedIssueUpsertOutcome =
  | { readonly status: 'linked'; readonly link: LinkedIssue; readonly changed: boolean }
  | { readonly status: 'dismissed' }
  | { readonly status: 'session-not-found' }
  | { readonly status: 'limit-reached' }

export interface LinkedIssueRepositoryShape {
  readonly upsert: (
    input: LinkedIssueUpsert,
  ) => Effect.Effect<LinkedIssueUpsertOutcome, SessionControlRepositoryError>
  readonly dismiss: (input: {
    readonly sessionId: SessionId
    readonly key: string
    readonly now: number
  }) => Effect.Effect<boolean, SessionControlRepositoryError>
  readonly listForSession: (
    sessionId: SessionId,
  ) => Effect.Effect<LinkedIssue[], SessionControlRepositoryError>
  readonly listForSessions: (
    sessionIds: readonly SessionId[] | null,
  ) => Effect.Effect<LinkedIssue[], SessionControlRepositoryError>
  readonly updateSnapshot: (input: {
    readonly key: string
    readonly snapshot: LinkedIssueSnapshot
  }) => Effect.Effect<readonly SessionId[], SessionControlRepositoryError>
  readonly sessionsLinking: (
    keys: readonly string[],
  ) => Effect.Effect<
    Readonly<Record<string, readonly IssueLinkedSession[]>>,
    SessionControlRepositoryError
  >
}

export class LinkedIssueRepository extends Context.Service<
  LinkedIssueRepository,
  LinkedIssueRepositoryShape
>()('OpenWaggle/LinkedIssueRepository') {}
