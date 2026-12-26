import {
  MAX_REVIEW_DRAFT_COMMENTS,
  MAX_REVIEW_DRAFT_TEXT_LENGTH,
  type ChangeRequestReviewDraftCommentInput,
} from '@shared/types/change-request-review-draft'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import {
  deleteReviewDraftComment,
  readReviewDraft,
  saveReviewDraftComment,
  setReviewDraftBody,
} from '../change-request-review-drafts'
import {
  HEAD_A,
  TARGET,
  storedCommentCount,
  useDraftDatabase,
  withDraftDatabase,
} from './change-request-review-drafts.test-support'

const COMMENT: ChangeRequestReviewDraftCommentInput = {
  path: 'src/a.ts',
  line: 3,
  side: 'left',
  body: 'Why?',
  headCommit: HEAD_A,
}

const TOO_LONG = 'x'.repeat(MAX_REVIEW_DRAFT_TEXT_LENGTH + 1)

describe('Review draft refusals', () => {
  useDraftDatabase()

  it('refuses a comment past the most a draft holds, and keeps the ones it has', async () => {
    const result = await withDraftDatabase(
      Effect.gen(function* () {
        for (let line = 1; line <= MAX_REVIEW_DRAFT_COMMENTS; line += 1) {
          yield* saveReviewDraftComment(TARGET, { ...COMMENT, line }, HEAD_A)
        }
        return {
          refused: yield* saveReviewDraftComment(TARGET, COMMENT, HEAD_A),
          count: yield* storedCommentCount,
        }
      }),
    )

    expect(result.refused).toMatchObject({ status: 'refused', reason: 'too-many-comments' })
    expect(result.count).toBe(MAX_REVIEW_DRAFT_COMMENTS)
  })

  it('refuses to replace a comment the draft does not hold', async () => {
    const result = await withDraftDatabase(
      Effect.gen(function* () {
        yield* saveReviewDraftComment(TARGET, COMMENT, HEAD_A)
        return yield* saveReviewDraftComment(TARGET, { ...COMMENT, id: 'gone' }, HEAD_A)
      }),
    )

    expect(result).toMatchObject({ status: 'refused', reason: 'unknown-comment' })
  })

  it.each([
    ['a body', setReviewDraftBody(TARGET, TOO_LONG, HEAD_A)],
    ['a comment', saveReviewDraftComment(TARGET, { ...COMMENT, body: TOO_LONG }, HEAD_A)],
  ])('refuses %s over the longest text a draft holds, and stores nothing', async (_, write) => {
    const result = await withDraftDatabase(
      Effect.gen(function* () {
        return { write: yield* write, read: yield* readReviewDraft(TARGET, HEAD_A) }
      }),
    )

    expect(result.write).toMatchObject({ status: 'refused', reason: 'too-long' })
    expect(result.read).toBeNull()
  })

  it('refuses a comment with no text', async () => {
    const result = await withDraftDatabase(
      saveReviewDraftComment(TARGET, { ...COMMENT, body: ' \n' }, HEAD_A),
    )

    expect(result).toMatchObject({ status: 'refused', reason: 'empty-comment' })
  })

  it('says each refusal in a sentence a person can act on', async () => {
    const result = await withDraftDatabase(
      saveReviewDraftComment(TARGET, { ...COMMENT, id: 'gone' }, HEAD_A),
    )

    expect(result).toEqual({
      status: 'refused',
      reason: 'unknown-comment',
      message:
        'This comment is no longer in the draft. It was deleted, or the review was submitted, in another window.',
    })
  })

  it('keeps drafts of two requests apart', async () => {
    const other = { ...TARGET, number: 8 }
    const result = await withDraftDatabase(
      Effect.gen(function* () {
        yield* setReviewDraftBody(TARGET, 'First.', HEAD_A)
        const saved = yield* saveReviewDraftComment(other, COMMENT, HEAD_A)
        const id = saved.status === 'saved' ? (saved.draft.comments[0]?.id ?? '') : ''
        yield* deleteReviewDraftComment(TARGET, id, HEAD_A)
        return {
          first: yield* readReviewDraft(TARGET, HEAD_A),
          second: yield* readReviewDraft(other, HEAD_A),
        }
      }),
    )

    expect(result.first).toMatchObject({ body: 'First.', comments: [] })
    expect(result.second).toMatchObject({
      key: 'github:github.com/o/r#8',
      comments: [{ id: expect.any(String) }],
    })
  })
})
