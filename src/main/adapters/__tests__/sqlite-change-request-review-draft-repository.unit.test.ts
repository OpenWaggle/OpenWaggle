import type { ChangeRequestReviewDraftCommentInput } from '@shared/types/change-request-review-draft'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import {
  HEAD_A,
  HEAD_B,
  TARGET,
  TARGET_KEY,
  storedCommentCount,
  storedDraftCount,
  useDraftDatabase,
  withDraftDatabase,
} from '../../application/__tests__/change-request-review-drafts.test-support'
import {
  type ReviewDraftWriteResult,
  clearReviewDraft,
  deleteReviewDraftComment,
  readReviewDraft,
  saveReviewDraftComment,
  setReviewDraftBody,
} from '../../application/change-request-review-drafts'
import {
  ChangeRequestReviewDraftRepository,
  type ReviewDraftRequest,
} from '../../ports/change-request-review-draft-repository'

const COMMENT: ChangeRequestReviewDraftCommentInput = {
  path: 'src/a.ts',
  line: 12,
  side: 'right',
  startLine: 10,
  body: 'Name this for what it holds.',
  headCommit: HEAD_A,
}

function savedDraftOf(result: ReviewDraftWriteResult) {
  if (result.status !== 'saved' || result.draft === null) {
    throw new Error(`Expected a saved draft, got ${JSON.stringify(result)}`)
  }
  return result.draft
}

describe('Review drafts in the Host database', () => {
  useDraftDatabase()

  it('keeps a draft across closing and reopening the database', async () => {
    await withDraftDatabase(
      Effect.gen(function* () {
        yield* setReviewDraftBody(TARGET, 'Looks close.', HEAD_A)
        yield* saveReviewDraftComment(TARGET, COMMENT, HEAD_A)
      }),
    )

    const draft = await withDraftDatabase(readReviewDraft(TARGET, HEAD_A))

    expect(draft).toMatchObject({
      key: TARGET_KEY,
      body: 'Looks close.',
      outdated: false,
      comments: [{ ...COMMENT, outdated: false }],
    })
  })

  it('reads a comment written on head A as outdated on head B, and keeps it', async () => {
    const drafts = await withDraftDatabase(
      Effect.gen(function* () {
        yield* saveReviewDraftComment(TARGET, COMMENT, HEAD_A)
        return {
          onB: yield* readReviewDraft(TARGET, HEAD_B),
          onA: yield* readReviewDraft(TARGET, HEAD_A),
          unknownHead: yield* readReviewDraft(TARGET, null),
        }
      }),
    )

    expect(drafts.onB?.outdated).toBe(true)
    expect(drafts.onB?.comments).toMatchObject([{ body: COMMENT.body, outdated: true }])
    expect(drafts.onA?.outdated).toBe(false)
    expect(drafts.unknownHead?.outdated).toBe(false)
  })

  it('removes the comments with the draft when it is cleared', async () => {
    const after = await withDraftDatabase(
      Effect.gen(function* () {
        yield* setReviewDraftBody(TARGET, 'Ready.', HEAD_A)
        yield* saveReviewDraftComment(TARGET, COMMENT, HEAD_A)
        yield* saveReviewDraftComment(TARGET, { ...COMMENT, line: 20 }, HEAD_A)
        const before = yield* storedCommentCount
        yield* clearReviewDraft(TARGET)
        return {
          before,
          comments: yield* storedCommentCount,
          draft: yield* readReviewDraft(TARGET, HEAD_A),
        }
      }),
    )

    expect(after).toEqual({ before: 2, comments: 0, draft: null })
  })

  it('replaces a comment in its place, on the head it was edited on', async () => {
    const draft = await withDraftDatabase(
      Effect.gen(function* () {
        const first = savedDraftOf(yield* saveReviewDraftComment(TARGET, COMMENT, HEAD_A))
        yield* saveReviewDraftComment(TARGET, { ...COMMENT, line: 30, body: 'Second.' }, HEAD_A)
        const id = first.comments[0]?.id ?? ''
        const edited = { id, path: COMMENT.path, line: 12, side: 'right', body: 'Edited.' } as const
        return savedDraftOf(
          yield* saveReviewDraftComment(TARGET, { ...edited, headCommit: HEAD_B }, HEAD_B),
        )
      }),
    )

    expect(draft.comments.map((comment) => [comment.body, comment.outdated])).toEqual([
      ['Edited.', false],
      ['Second.', true],
    ])
    expect(draft.comments[0]).not.toHaveProperty('startLine')
    expect(draft.outdated).toBe(true)
  })

  it('deletes a draft once its last comment goes and it has no body', async () => {
    const result = await withDraftDatabase(
      Effect.gen(function* () {
        const draft = savedDraftOf(yield* saveReviewDraftComment(TARGET, COMMENT, HEAD_A))
        const id = draft.comments[0]?.id ?? ''
        return {
          deleted: yield* deleteReviewDraftComment(TARGET, id, HEAD_A),
          again: yield* deleteReviewDraftComment(TARGET, id, HEAD_A),
          read: yield* readReviewDraft(TARGET, HEAD_A),
        }
      }),
    )

    expect(result).toEqual({
      deleted: { status: 'saved', draft: null },
      again: { status: 'saved', draft: null },
      read: null,
    })
  })

  it('deletes a draft whose body is emptied and that holds no comment', async () => {
    const result = await withDraftDatabase(
      Effect.gen(function* () {
        yield* setReviewDraftBody(TARGET, 'Draft.', HEAD_A)
        return {
          emptied: yield* setReviewDraftBody(TARGET, '', HEAD_A),
          read: yield* readReviewDraft(TARGET, HEAD_A),
        }
      }),
    )

    expect(result).toEqual({ emptied: { status: 'saved', draft: null }, read: null })
  })

  // sqlite-change-request-review-draft-repository.ts kept any number of drafts.
  it('drops the draft touched longest ago when a new one passes the cap, with its comments', async () => {
    const MAX_DRAFTS = 2
    const request = (number: number) => {
      const named: ReviewDraftRequest = {
        key: `github:github.com/o/r#${String(number)}`,
        repository: TARGET.repository,
        number,
      }
      return named
    }
    const result = await withDraftDatabase(
      Effect.gen(function* () {
        const drafts = yield* ChangeRequestReviewDraftRepository
        const setBody = (number: number, now: number) =>
          drafts.setBody({ request: request(number), body: 'Draft.', now, maxDrafts: MAX_DRAFTS })
        yield* drafts.saveComment({
          ...COMMENT,
          startLine: null,
          request: request(1),
          id: 'c1',
          replace: false,
          now: 1,
          maxComments: 200,
          maxDrafts: MAX_DRAFTS,
        })
        yield* setBody(2, 2)
        // Touching the first keeps it; the second is now the one untouched longest.
        yield* setBody(1, 3)
        yield* setBody(3, 4)
        return {
          kept: [yield* drafts.read(request(1).key), yield* drafts.read(request(3).key)].map(
            (draft) => draft?.key,
          ),
          dropped: yield* drafts.read(request(2).key),
          stored: yield* storedDraftCount,
        }
      }),
    )

    expect(result).toEqual({
      kept: [request(1).key, request(3).key],
      dropped: null,
      stored: MAX_DRAFTS,
    })
  })

  it('keeps 500 drafts through the Host, and drops the oldest for the 501st', async () => {
    const MAX_DRAFTS = 500
    const stored = await withDraftDatabase(
      Effect.gen(function* () {
        for (let number = 1; number <= MAX_DRAFTS + 1; number++) {
          yield* setReviewDraftBody({ ...TARGET, number }, 'Draft.', HEAD_A)
        }
        return {
          count: yield* storedDraftCount,
          first: yield* readReviewDraft({ ...TARGET, number: 1 }, HEAD_A),
          second: yield* readReviewDraft({ ...TARGET, number: 2 }, HEAD_A),
        }
      }),
    )

    expect(stored.count).toBe(MAX_DRAFTS)
    expect(stored.first).toBeNull()
    expect(stored.second).not.toBeNull()
  })
})
