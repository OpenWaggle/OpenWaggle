import {
  outdatedCommentRefusal,
  removeSubmittedFromDraft,
  type SubmittedReview,
} from './change-request-review-draft-submitted'
import { matchBy } from '@openwaggle/ts-match'
import type { SchemaType } from '@shared/schema'
import type { changeRequestReviewDraftOperationSchema } from '@shared/schemas/change-request-review-draft'
import type { ChangeRequestTarget } from '@shared/types/change-request-driver'
import type { ChangeRequestReviewDraftResult } from '@shared/types/change-request-review-draft'
import type { LinkedChangeRequestTarget } from '@shared/types/linked-change-request'
import * as Effect from 'effect/Effect'
import { sourceControlSettingsAccess } from '../services/source-control/source-control-runtime'
import { requestTarget } from '../services/source-control/change-request-url-target'
import {
  clearReviewDraft,
  deleteReviewDraftComment,
  readReviewDraft,
  saveReviewDraftComment,
  setReviewDraftBody,
} from './change-request-review-drafts'

/*
 * `change-requests:review-draft` (ADR 0108): a window names the request by its address, as every
 * Pull requests page channel does, and the Host keys the draft by the request.
 */

type DraftOperation = SchemaType<typeof changeRequestReviewDraftOperationSchema>

const UNKEYED: ChangeRequestReviewDraftResult = {
  status: 'refused',
  reason: 'unsupported-request',
  message:
    'OpenWaggle cannot keep a review draft for this request because it cannot read its address.',
}

/** The request an address names on a host whose provider is known, as the page's reads find it. */
function draftTargetOf(target: LinkedChangeRequestTarget) {
  return Effect.promise(() => requestTarget(target, sourceControlSettingsAccess)).pipe(
    Effect.map((request) => ('ok' in request ? null : request)),
  )
}

function run(request: ChangeRequestTarget, operation: DraftOperation) {
  return matchBy(operation, 'op').cases((group) => [
    group('read', ({ headCommit }) =>
      readReviewDraft(request, headCommit).pipe(
        Effect.map((draft) => {
          const result: ChangeRequestReviewDraftResult = { status: 'saved', draft }
          return result
        }),
      ),
    ),
    group('save-comment', ({ comment, headCommit }) =>
      saveReviewDraftComment(request, comment, headCommit),
    ),
    group('delete-comment', ({ id, headCommit }) =>
      deleteReviewDraftComment(request, id, headCommit),
    ),
    group('set-body', ({ body, headCommit }) => setReviewDraftBody(request, body, headCommit)),
    group('clear', () =>
      clearReviewDraft(request).pipe(
        Effect.as<ChangeRequestReviewDraftResult>({ status: 'saved', draft: null }),
      ),
    ),
  ])
}

/* The store loads with the pull request tools' module, which binds it over the Host's database. */
export function runReviewDraftOperation(
  target: LinkedChangeRequestTarget,
  operation: DraftOperation,
) {
  return draftTargetOf(target).pipe(
    Effect.flatMap((request) =>
      request === null ? Effect.succeed(UNKEYED) : run(request, operation),
    ),
  )
}

/** Refuses a review whose line comments the draft holds for another head (null: send it). */
export function outdatedCommentRefusalOf(
  target: LinkedChangeRequestTarget,
  review: SubmittedReview,
) {
  return draftTargetOf(target).pipe(
    Effect.flatMap((request) =>
      request === null ? Effect.succeed(null) : outdatedCommentRefusal(request, review),
    ),
  )
}

/**
 * Takes a review a window submitted out of the draft of the request an address names; an address
 * with no key has none. `startedAt` is the Host's time when the submit began.
 */
export function removeSubmittedReviewOf(
  target: LinkedChangeRequestTarget,
  review: SubmittedReview,
  startedAt: number,
) {
  return draftTargetOf(target).pipe(
    Effect.flatMap((request) =>
      request === null ? Effect.void : removeSubmittedFromDraft(request, review, startedAt),
    ),
  )
}
