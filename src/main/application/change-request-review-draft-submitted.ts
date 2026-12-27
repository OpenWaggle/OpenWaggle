import { safeDecodeUnknown } from '@shared/schema'
import { changeRequestWriteSchema } from '@shared/schemas/change-request-write'
import type { ChangeRequestTarget } from '@shared/types/change-request-driver'
import type {
  ChangeRequestWrite,
  ChangeRequestWriteResult,
} from '@shared/types/change-request-write'
import * as Effect from 'effect/Effect'
import {
  ChangeRequestReviewDraftRepository,
  type StoredReviewDraft,
  type StoredReviewDraftComment,
} from '../ports/change-request-review-draft-repository'
import { draftRequestOf } from './change-request-review-drafts'

/*
 * What a submitted review takes out of the draft (ADR 0108): the comments it sent, every outdated
 * comment (written on another head) last written before the submit began, whichever window wrote
 * it, and the body when it is still the one sent. A comment or a body written after the submit
 * began stays, and so does a comment edited between the read here and the delete.
 */

export type SubmittedReview = Extract<ChangeRequestWrite, { readonly action: 'submit-review' }>
type SubmittedComment = SubmittedReview['comments'][number]

/** The review a window's write submits, or null for any other write. */
export function submittedReviewOf(raw: unknown) {
  const decoded = safeDecodeUnknown(changeRequestWriteSchema, raw)
  if (!decoded.success || decoded.data.action !== 'submit-review') return null
  const review: SubmittedReview = decoded.data
  return review
}

/** The window sends a range's start only when it is before the end line (draft-lines.ts). */
function sentStartLine(comment: StoredReviewDraftComment) {
  return comment.startLine !== null && comment.startLine < comment.line ? comment.startLine : null
}

function isSent(comment: StoredReviewDraftComment, sent: SubmittedComment) {
  return (
    comment.path === sent.path &&
    comment.line === sent.line &&
    comment.side === sent.side &&
    sentStartLine(comment) === (sent.startLine ?? null) &&
    comment.body === sent.body
  )
}

/** One draft comment per sent comment, and the outdated ones written before the submit began. */
function submittedComments(draft: StoredReviewDraft, review: SubmittedReview, startedAt: number) {
  const taken = new Set<StoredReviewDraftComment>()
  for (const sent of review.comments) {
    const match = draft.comments.find((comment) => !taken.has(comment) && isSent(comment, sent))
    if (match !== undefined) taken.add(match)
  }
  for (const comment of draft.comments) {
    if (comment.headCommit !== review.expectedHeadCommit && comment.updatedAt < startedAt) {
      taken.add(comment)
    }
  }
  return [...taken]
}

/**
 * The sent comments the draft holds only for another head than the review's: their lines belong
 * to that head's diff. A sent comment the draft does not hold is not judged.
 */
function writtenOnAnotherHead(draft: StoredReviewDraft, review: SubmittedReview) {
  return review.comments.filter((sent) => {
    const drafts = draft.comments.filter((comment) => isSent(comment, sent))
    return (
      drafts.length > 0 &&
      drafts.every((comment) => comment.headCommit !== review.expectedHeadCommit)
    )
  })
}

function outdatedMessage(count: number) {
  const which = count === 1 ? 'one line comment was' : `${count} line comments were`
  return `OpenWaggle did not submit this review: ${which} written on another commit, and the lines may not match this one. Write them again on this commit or delete them, then submit.`
}

/**
 * The refusal of a review that sends a line comment its draft holds for another commit than the
 * pinned head, or null. The window leaves such comments out; this holds for a window that did not.
 */
export function outdatedCommentRefusal(target: ChangeRequestTarget, review: SubmittedReview) {
  return Effect.gen(function* () {
    const request = draftRequestOf(target)
    if (request === null || review.comments.length === 0) return null
    const draft = yield* (yield* ChangeRequestReviewDraftRepository).read(request.key)
    const outdated = draft === null ? [] : writtenOnAnotherHead(draft, review)
    if (outdated.length === 0) return null
    const refusal: ChangeRequestWriteResult = {
      status: 'refused',
      code: 'rejected',
      message: outdatedMessage(outdated.length),
    }
    return refusal
  })
}

/** Takes a submitted review out of the request's draft; `startedAt` is when the submit began. */
export function removeSubmittedFromDraft(
  target: ChangeRequestTarget,
  review: SubmittedReview,
  startedAt: number,
) {
  return Effect.gen(function* () {
    const request = draftRequestOf(target)
    if (request === null) return
    const repository = yield* ChangeRequestReviewDraftRepository
    const draft = yield* repository.read(request.key)
    if (draft === null) return
    yield* repository.removeSubmitted({
      key: request.key,
      comments: submittedComments(draft, review, startedAt),
      // The window sends the body trimmed; a body changed since is not this one.
      body: draft.body.trim() === review.body ? draft.body : null,
    })
  })
}
