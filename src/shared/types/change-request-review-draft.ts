import type { ChangeRequestReviewCommentDraft } from './change-request-conversation'

/*
 * Review drafts the Host keeps until they are submitted (issue #702 story 41, ADR 0108): a
 * review's body and line comments for one request, in the Host's database, so they survive a
 * restart and a closed window. A draft belongs to the request (host, repository, number), not to a
 * Session or a window.
 */

/** The most line comments one draft holds. */
export const MAX_REVIEW_DRAFT_COMMENTS = 200
/** The longest body a draft or one of its comments may hold, in characters. */
export const MAX_REVIEW_DRAFT_TEXT_LENGTH = 65_536

/** One line comment of a draft. Its line numbers belong to the diff of `headCommit`. */
export interface ChangeRequestReviewDraftComment extends ChangeRequestReviewCommentDraft {
  /** The Host's id of the comment, stable while the draft lives. */
  readonly id: string
  /** The request's head commit when the comment was written or last edited. */
  readonly headCommit: string
  /** Milliseconds since the epoch. */
  readonly createdAt: number
  readonly updatedAt: number
  /** Its head is not the one the reader asked with: its lines may no longer match the diff. */
  readonly outdated: boolean
}

/** A request's draft review as read against the head commit the window shows. */
export interface ChangeRequestReviewDraft {
  /** The request's key, as `linkedChangeRequestKey` writes it. */
  readonly key: string
  readonly body: string
  /** Oldest first. */
  readonly comments: readonly ChangeRequestReviewDraftComment[]
  readonly updatedAt: number
  /** At least one comment is outdated. The draft is kept; the person decides what to do. */
  readonly outdated: boolean
}

/** A line comment to add (no `id`) or to replace (its `id`), written on `headCommit`. */
export interface ChangeRequestReviewDraftCommentInput extends ChangeRequestReviewCommentDraft {
  readonly id?: string
  readonly headCommit: string
}
