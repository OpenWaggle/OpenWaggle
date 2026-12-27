import type {
  ChangeRequestActor,
  ChangeRequestLabel,
  ChangeRequestReviewVerdict,
} from './change-request-hosted'

/* A change request's conversation, review threads, timeline and the writes that act on them. */

export const CHANGE_REQUEST_REACTIONS = [
  'thumbs-up',
  'thumbs-down',
  'laugh',
  'hooray',
  'confused',
  'heart',
  'rocket',
  'eyes',
] as const
export type ChangeRequestReactionContent = (typeof CHANGE_REQUEST_REACTIONS)[number]

export interface ChangeRequestReaction {
  readonly content: ChangeRequestReactionContent
  readonly count: number
  readonly viewerReacted: boolean
}

/** A top-level comment, a submitted review's own text, or a comment inside a review thread. */
export type ChangeRequestCommentKind = 'comment' | 'review' | 'review-comment'

export interface ChangeRequestComment {
  /** The host's id, used to edit, react to or reply to the comment. */
  readonly id: string
  readonly kind: ChangeRequestCommentKind
  readonly author: ChangeRequestActor | null
  readonly body: string
  readonly createdAt: string
  readonly editedAt: string | null
  readonly url: string | null
  /** The verdict of a `review` entry. */
  readonly reviewVerdict?: ChangeRequestReviewVerdict | 'dismissed' | 'pending'
  readonly reactions?: readonly ChangeRequestReaction[]
  readonly viewerCanEdit?: boolean
  /** False when the entry takes no reaction; absent, the host's `reactions` capability decides. */
  readonly viewerCanReact?: boolean
}

export type ChangeRequestDiffSide = 'left' | 'right'

/** A thread on diff lines, or on the request as a whole (GitLab overview threads) when `path` is null. */
export interface ChangeRequestReviewThread {
  readonly id: string
  readonly path: string | null
  readonly line: number | null
  readonly side: ChangeRequestDiffSide
  readonly resolved: boolean
  /** The lines it was written on have changed since. */
  readonly outdated: boolean
  readonly comments: readonly ChangeRequestComment[]
  /** More comments exist on the host than `comments` holds. */
  readonly truncated?: boolean
  readonly viewerCanResolve?: boolean
  readonly viewerCanReply?: boolean
}

export type ChangeRequestTimelineKind =
  | 'committed'
  | 'force-pushed'
  | 'review-requested'
  | 'labeled'
  | 'unlabeled'
  | 'renamed'
  | 'base-changed'
  | 'ready'
  | 'draft'
  | 'closed'
  | 'reopened'
  | 'merged'
  | 'other'

export interface ChangeRequestTimelineEvent {
  readonly id: string
  readonly kind: ChangeRequestTimelineKind
  readonly actor: ChangeRequestActor | null
  readonly createdAt: string
  /** One plain line saying what happened, written by the driver. */
  readonly text: string | null
}

/**
 * A request's activity. Ids are unique within one answer: each comment, review, thread and
 * timeline event appears once, even when the host listed it twice across pages.
 */
export interface ChangeRequestActivity {
  readonly conversation: readonly ChangeRequestComment[]
  readonly reviewThreads: readonly ChangeRequestReviewThread[]
  readonly timeline: readonly ChangeRequestTimelineEvent[]
  /** The host holds more than was read. */
  readonly truncated: boolean
}

/** A line comment written before its review is submitted. */
export interface ChangeRequestReviewCommentDraft {
  readonly path: string
  readonly line: number
  readonly side: ChangeRequestDiffSide
  /** First line of a range, when the comment covers several; on `side` too, as a range is one-sided. */
  readonly startLine?: number
  readonly body: string
}

interface ChangeRequestReviewBase {
  readonly verdict: ChangeRequestReviewVerdict
  readonly body: string
}

/**
 * A review. One with line comments is pinned to the head commit the comments were written on,
 * since their line numbers belong to that diff; hosts that can pin a review without them do too.
 */
export type ChangeRequestReviewInput =
  | (ChangeRequestReviewBase & {
      readonly comments: readonly []
      readonly expectedHeadCommit?: string
    })
  | (ChangeRequestReviewBase & {
      readonly comments: readonly [
        ChangeRequestReviewCommentDraft,
        ...ChangeRequestReviewCommentDraft[],
      ]
      readonly expectedHeadCommit: string
    })

export interface ChangeRequestCommentUpdate {
  readonly commentId: string
  readonly kind: ChangeRequestCommentKind
  readonly body: string
}

export interface ChangeRequestThreadReply {
  readonly threadId: string
  readonly body: string
}

export interface ChangeRequestThreadResolution {
  readonly threadId: string
  readonly resolved: boolean
}

export interface ChangeRequestReactionInput {
  /** A comment id; absent reacts to the request's description. */
  readonly subjectId?: string
  readonly content: ChangeRequestReactionContent
  readonly reacted: boolean
}

export type ChangeRequestReviewerKind = 'user' | 'team'

export interface ChangeRequestReviewerCandidate extends ChangeRequestActor {
  /** The host's id for the user or team, passed back to set reviewers. */
  readonly id: string
  readonly kind: ChangeRequestReviewerKind
  readonly requested: boolean
}

export interface ChangeRequestReviewerCandidates {
  readonly candidates: readonly ChangeRequestReviewerCandidate[]
  readonly truncated: boolean
}

export interface ChangeRequestReviewersInput {
  readonly reviewers: readonly { readonly id: string; readonly kind: ChangeRequestReviewerKind }[]
  /** True requests them, false removes the request. */
  readonly requested: boolean
}

export interface ChangeRequestLabelCandidate extends ChangeRequestLabel {
  readonly applied: boolean
}

export interface ChangeRequestLabelCandidates {
  readonly candidates: readonly ChangeRequestLabelCandidate[]
  readonly truncated: boolean
}

export interface ChangeRequestLabelsInput {
  readonly labels: readonly string[]
  /** True adds them, false removes them. */
  readonly applied: boolean
}
