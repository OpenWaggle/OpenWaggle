import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { ChangeRequestDiffSide } from '@shared/types/change-request-conversation'
import * as Context from 'effect/Context'
import type * as Effect from 'effect/Effect'
import type { SessionControlRepositoryError } from '../errors'

/*
 * Review drafts the Host keeps until they are submitted (issue #702 story 41, ADR 0108), one per
 * change request. A draft with no body and no comments is not kept: the write that empties it
 * deletes it. A write that starts a draft past `maxDrafts` drops the drafts touched longest ago.
 */

/** The request a draft belongs to, with the key `linkedChangeRequestKey` writes for it. */
export interface ReviewDraftRequest {
  readonly key: string
  readonly repository: SourceControlRepositoryIdentity
  readonly number: number
}

/** One line comment as stored, before it is read against a head commit. */
export interface StoredReviewDraftComment {
  readonly id: string
  readonly path: string
  readonly line: number
  readonly side: ChangeRequestDiffSide
  readonly startLine: number | null
  readonly body: string
  readonly headCommit: string
  readonly createdAt: number
  readonly updatedAt: number
}

export interface StoredReviewDraft {
  readonly key: string
  readonly body: string
  /** Oldest first. */
  readonly comments: readonly StoredReviewDraftComment[]
  readonly updatedAt: number
}

/** A comment to write. `replace` names the comment it replaces; without it, `id` is a new one. */
export interface ReviewDraftCommentWrite {
  readonly request: ReviewDraftRequest
  readonly id: string
  readonly replace: boolean
  readonly path: string
  readonly line: number
  readonly side: ChangeRequestDiffSide
  readonly startLine: number | null
  readonly body: string
  readonly headCommit: string
  readonly now: number
  /** The most comments the draft may hold once a new one is added. */
  readonly maxComments: number
  /** The most requests with a draft once this one is kept. */
  readonly maxDrafts: number
}

export type ReviewDraftCommentWriteOutcome =
  | { readonly status: 'saved'; readonly draft: StoredReviewDraft }
  | { readonly status: 'unknown-comment' }
  | { readonly status: 'too-many-comments' }

export interface ChangeRequestReviewDraftRepositoryShape {
  /** The request's draft, or null when it has none. */
  readonly read: (
    key: string,
  ) => Effect.Effect<StoredReviewDraft | null, SessionControlRepositoryError>
  /** Adds a comment, or replaces the one `id` names; refuses a replace of a comment it lacks. */
  readonly saveComment: (
    input: ReviewDraftCommentWrite,
  ) => Effect.Effect<ReviewDraftCommentWriteOutcome, SessionControlRepositoryError>
  /** Deletes a comment, if the draft holds it; answers the draft as it is now. */
  readonly deleteComment: (input: {
    readonly key: string
    readonly id: string
    readonly now: number
  }) => Effect.Effect<StoredReviewDraft | null, SessionControlRepositoryError>
  /** Sets the review's body; answers the draft as it is now. */
  readonly setBody: (input: {
    readonly request: ReviewDraftRequest
    readonly body: string
    readonly now: number
    readonly maxDrafts: number
  }) => Effect.Effect<StoredReviewDraft | null, SessionControlRepositoryError>
  /** Deletes the draft and its comments. */
  readonly clear: (key: string) => Effect.Effect<void, SessionControlRepositoryError>
  /**
   * After a submitted review: deletes each of `comments` that is still as the caller read it
   * (same body, same `updatedAt`), and empties the body when it is still `body` (null keeps it).
   * Whatever was written or edited since the caller read the draft stays.
   */
  readonly removeSubmitted: (input: {
    readonly key: string
    readonly comments: readonly Pick<StoredReviewDraftComment, 'id' | 'body' | 'updatedAt'>[]
    readonly body: string | null
  }) => Effect.Effect<void, SessionControlRepositoryError>
}

export class ChangeRequestReviewDraftRepository extends Context.Service<
  ChangeRequestReviewDraftRepository,
  ChangeRequestReviewDraftRepositoryShape
>()('@openwaggle/ChangeRequestReviewDraftRepository') {}
