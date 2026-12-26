import type {
  ChangeRequestActivity,
  ChangeRequestComment,
} from '@shared/types/change-request-conversation'
import type { ChangeRequestActor } from '@shared/types/change-request-hosted'

/*
 * The header's reviewers with where each stands: the people asked for a review who have not
 * answered, and each reviewer's latest submitted review. The request's author is no reviewer.
 */

export type ReviewerState =
  | 'changes-requested'
  | 'approved'
  | 'requested'
  | 'commented'
  | 'dismissed'

export interface DetailReviewer {
  readonly login: string
  readonly state: ReviewerState
}

const ORDER: readonly ReviewerState[] = [
  'changes-requested',
  'approved',
  'requested',
  'commented',
  'dismissed',
]

function stateOfReview(review: ChangeRequestComment) {
  if (review.reviewVerdict === 'approve') return 'approved'
  if (review.reviewVerdict === 'request-changes') return 'changes-requested'
  if (review.reviewVerdict === 'dismissed') return 'dismissed'
  if (review.reviewVerdict === 'comment') return 'commented'
  return null
}

/** Each reviewer's latest review that says where they stand. */
function latestReviews(activity: ChangeRequestActivity | null, author: string | null) {
  const latest = new Map<string, ReviewerState>()
  const reviews = (activity?.conversation ?? [])
    .filter((comment) => comment.kind === 'review' && comment.author !== null)
    .sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt))
  for (const review of reviews) {
    const login = review.author?.login
    const state = stateOfReview(review)
    if (login === undefined || login === author || state === null) continue
    // A comment after an approval or a change request does not take it back.
    const previous = latest.get(login)
    if (state === 'commented' && previous !== undefined && previous !== 'commented') continue
    latest.set(login, state)
  }
  return latest
}

export function detailReviewers(input: {
  readonly author: string | null
  readonly requested: readonly ChangeRequestActor[]
  readonly activity: ChangeRequestActivity | null
}) {
  const states = latestReviews(input.activity, input.author)
  // Asked again after a review: the request stands until they answer.
  for (const actor of input.requested) states.set(actor.login, 'requested')
  const reviewers = [...states].map(([login, state]) => {
    const reviewer: DetailReviewer = { login, state }
    return reviewer
  })
  return reviewers.sort(
    (left, right) =>
      ORDER.indexOf(left.state) - ORDER.indexOf(right.state) ||
      left.login.localeCompare(right.login),
  )
}
