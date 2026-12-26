import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import {
  ChangeRequestReviewDraftRepository,
  type ReviewDraftCommentWrite,
} from '../../ports/change-request-review-draft-repository'
import {
  removeSubmittedFromDraft,
  type SubmittedReview,
} from '../change-request-review-draft-submitted'
import {
  HEAD_A,
  HEAD_B,
  TARGET,
  TARGET_KEY,
  useDraftDatabase,
  withDraftDatabase,
} from './change-request-review-drafts.test-support'

/*
 * A submitted review leaves the rest of its draft (#743 review 1b): change-request-page-channels.ts
 * cleared the whole draft after the submit, so a comment another window added meanwhile was lost.
 */

const REQUEST = { key: TARGET_KEY, repository: TARGET.repository, number: TARGET.number }
const SUBMIT_BEGAN = 2_000

function comment(id: string, body: string, headCommit: string, now: number) {
  const write: ReviewDraftCommentWrite = {
    request: REQUEST,
    id,
    replace: false,
    path: 'src/a.ts',
    line: 4,
    side: 'right',
    startLine: null,
    body,
    headCommit,
    now,
    maxComments: 50,
    maxDrafts: 500,
  }
  return write
}

const REVIEW: SubmittedReview = {
  action: 'submit-review',
  verdict: 'comment',
  body: 'Summary',
  comments: [{ path: 'src/a.ts', line: 4, side: 'right', body: 'Sent' }],
  expectedHeadCommit: HEAD_A,
}

function afterSubmit(body: string, review: SubmittedReview = REVIEW) {
  return withDraftDatabase(
    Effect.gen(function* () {
      const drafts = yield* ChangeRequestReviewDraftRepository
      yield* drafts.setBody({ request: REQUEST, body, now: 1_000, maxDrafts: 500 })
      yield* drafts.saveComment(comment('sent', 'Sent', HEAD_A, 1_000))
      yield* drafts.saveComment(comment('outdated', 'Old head', HEAD_B, 1_000))
      // Another window adds these while the review is on its way to the host.
      yield* drafts.saveComment(comment('later', 'Written meanwhile', HEAD_A, 2_500))
      yield* drafts.saveComment(comment('later-new-head', 'On a new head', HEAD_B, 2_500))
      yield* removeSubmittedFromDraft(TARGET, review, SUBMIT_BEGAN)
      return yield* drafts.read(TARGET_KEY)
    }),
  )
}

describe('a submitted review in its draft', () => {
  useDraftDatabase()

  it('takes out what it sent and the outdated comments, and keeps what came after', async () => {
    const draft = await afterSubmit('  Summary \n')

    expect(draft?.body).toBe('')
    expect(draft?.comments.map((kept) => kept.id)).toEqual(['later', 'later-new-head'])
  })

  it('keeps a body written since the submit began', async () => {
    const draft = await afterSubmit('Summary, and a second thought')

    expect(draft?.body).toBe('Summary, and a second thought')
  })

  it('deletes the draft once nothing is left', async () => {
    const draft = await withDraftDatabase(
      Effect.gen(function* () {
        const drafts = yield* ChangeRequestReviewDraftRepository
        yield* drafts.setBody({ request: REQUEST, body: 'Summary', now: 1_000, maxDrafts: 500 })
        yield* drafts.saveComment(comment('sent', 'Sent', HEAD_A, 1_000))
        yield* removeSubmittedFromDraft(TARGET, REVIEW, SUBMIT_BEGAN)
        return yield* drafts.read(TARGET_KEY)
      }),
    )

    expect(draft).toBeNull()
  })

  // sqlite-change-request-review-draft-repository.ts deleted by id, so a comment edited between
  // the read and the delete went with its new text.
  it('keeps a comment edited after the draft was read', async () => {
    const draft = await withDraftDatabase(
      Effect.gen(function* () {
        const drafts = yield* ChangeRequestReviewDraftRepository
        yield* drafts.saveComment(comment('sent', 'Sent', HEAD_A, 1_000))
        const read = yield* drafts.read(TARGET_KEY)
        yield* drafts.saveComment({
          ...comment('sent', 'Sent, then edited', HEAD_A, 2_500),
          replace: true,
        })
        yield* drafts.removeSubmitted({
          key: TARGET_KEY,
          comments: read?.comments ?? [],
          body: null,
        })
        return yield* drafts.read(TARGET_KEY)
      }),
    )

    expect(draft?.comments.map((kept) => kept.body)).toEqual(['Sent, then edited'])
  })
})
