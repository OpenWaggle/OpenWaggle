import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import { runReviewDraftOperation } from '../change-request-review-draft-operation'
import {
  HEAD_A,
  storedDraftCount,
  useDraftDatabase,
  withDraftDatabase,
} from './change-request-review-drafts.test-support'

/* `change-requests:review-draft`: a window names the request by address (ADR 0108). */

vi.mock('../../services/source-control/source-control-runtime', () => ({
  sourceControlSettingsAccess: () => ({
    read: async () => ({ sourceControlDetectedHostProviders: {}, sourceControlHostProviders: {} }),
  }),
}))

const URL = 'https://github.com/O/R/pull/7'
const COMMENT = {
  path: 'a.ts',
  line: 3,
  side: 'right',
  body: 'Why?',
  headCommit: HEAD_A,
} as const

describe("the review draft channel's operations", () => {
  useDraftDatabase()

  it('keeps a draft for the request an address names, whatever its form', async () => {
    const draft = await withDraftDatabase(
      Effect.gen(function* () {
        yield* runReviewDraftOperation(
          { url: URL },
          { op: 'set-body', body: 'Hi', headCommit: HEAD_A },
        )
        yield* runReviewDraftOperation(
          { url: 'https://github.com/o/r/pull/7/files' },
          { op: 'save-comment', comment: COMMENT, headCommit: HEAD_A },
        )
        return yield* runReviewDraftOperation({ url: URL }, { op: 'read', headCommit: HEAD_A })
      }),
    )

    expect(draft).toMatchObject({
      status: 'saved',
      draft: { body: 'Hi', comments: [{ path: 'a.ts', body: 'Why?', outdated: false }] },
    })
  })

  it('clears the draft', async () => {
    const draft = await withDraftDatabase(
      Effect.gen(function* () {
        yield* runReviewDraftOperation(
          { url: URL },
          { op: 'set-body', body: 'Hi', headCommit: HEAD_A },
        )
        yield* runReviewDraftOperation({ url: URL }, { op: 'clear' })
        return yield* runReviewDraftOperation({ url: URL }, { op: 'read', headCommit: HEAD_A })
      }),
    )

    expect(draft).toEqual({ status: 'saved', draft: null })
  })

  // The page's reads find the request the same way (change-request-url-target.ts).
  it.each([
    ['a page that is no request', 'https://github.com/o/r/issues/7'],
    ['a host Settings do not say runs GitHub', 'https://example.com/o/r/pull/7'],
    ['a TanStack Source request', 'https://source.tanstack.com/@o/r/pull/7'],
  ])('refuses the address of %s', async (_name, url) => {
    const answer = await withDraftDatabase(
      Effect.gen(function* () {
        const refused = yield* runReviewDraftOperation(
          { url },
          { op: 'set-body', body: 'Hi', headCommit: HEAD_A },
        )
        return { refused, stored: yield* storedDraftCount }
      }),
    )

    expect(answer).toEqual({
      refused: expect.objectContaining({ status: 'refused', reason: 'unsupported-request' }),
      stored: 0,
    })
  })
})
