import type {
  ChangeRequestReviewDraft,
  ChangeRequestReviewDraftOperation,
  ChangeRequestReviewDraftResult,
} from '@shared/types/change-request-review-draft'
import { act, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHookWithQueryClient } from '@/test-utils/query-test-utils'
import {
  useChangeRequestReviewDraft,
  useChangeRequestReviewDraftActions,
} from '../change-request-review-draft'
import { changeRequestPageKeys } from '../change-request-page-keys'

/*
 * A draft's answer belongs to the head it was asked with: its comments' `outdated` flags are the
 * Host's for that head. A save that answers after "Load new commits" moved the pin must not write
 * the old head's flags under the new head (issue #702).
 */

const mocks = vi.hoisted(() => ({ changeRequestReviewDraft: vi.fn() }))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    changeRequestReviewDraft: mocks.changeRequestReviewDraft,
  }),
}))

const URL = 'https://github.com/o/r/pull/12'
const OLD_HEAD = 'old-head'
const NEW_HEAD = 'new-head'

/** The Host's draft as read against `headCommit`: one comment written on the old head. */
function draftFor(headCommit: string | null, body: string) {
  const outdated = headCommit !== OLD_HEAD
  const draft: ChangeRequestReviewDraft = {
    key: 'github:github.com/o/r#12',
    body,
    comments: [
      {
        id: 'c1',
        path: 'src/a.ts',
        line: 3,
        side: 'right',
        body: 'Rename this',
        headCommit: OLD_HEAD,
        createdAt: 1,
        updatedAt: 1,
        outdated,
      },
    ],
    updatedAt: 1,
    outdated,
  }
  const saved: ChangeRequestReviewDraftResult = { status: 'saved', draft }
  return saved
}

function headOf(operation: ChangeRequestReviewDraftOperation) {
  return 'headCommit' in operation ? operation.headCommit : null
}

let body = ''

beforeEach(() => {
  vi.clearAllMocks()
  body = ''
  mocks.changeRequestReviewDraft.mockImplementation(
    async (_target: unknown, operation: ChangeRequestReviewDraftOperation) =>
      draftFor(headOf(operation), body),
  )
})

function renderDraft() {
  return renderHookWithQueryClient(
    ({ pin }: { readonly pin: string }) => ({
      shown: useChangeRequestReviewDraft(URL, pin),
      actions: useChangeRequestReviewDraftActions(URL, pin),
    }),
    { initialProps: { pin: OLD_HEAD } },
  )
}

describe('a draft save that answers after the pin moved', () => {
  // Fails with `onSuccess` writing under the render's `headCommit`
  // (queries/change-request-review-draft.ts): the old head's flags showed under the new head.
  it('keeps the shown head’s flags, and shows the saved body once the new head is read', async () => {
    const view = renderDraft()
    await waitFor(() => expect(view.result.current.shown.loaded).toBe(true))
    let answer: (result: ChangeRequestReviewDraftResult) => void = () => undefined
    mocks.changeRequestReviewDraft.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve
        }),
    )
    // What the new head's read holds when the save resolves, and the form drops its typed text.
    let bodyWhenSaved: string | null | undefined
    void view.result.current.actions.setBody('Looks good').then(() => {
      const shown = view.client.getQueryData<ChangeRequestReviewDraftResult>(
        changeRequestPageKeys.reviewDraft(URL, NEW_HEAD),
      )
      bodyWhenSaved = shown?.status === 'saved' ? (shown.draft?.body ?? null) : null
    })

    await waitFor(() =>
      expect(mocks.changeRequestReviewDraft).toHaveBeenLastCalledWith(
        { url: URL },
        { op: 'set-body', body: 'Looks good', headCommit: OLD_HEAD },
      ),
    )

    // Load new commits: the draft is read against the new head before the save answers.
    view.rerender({ pin: NEW_HEAD })
    await waitFor(() => expect(view.result.current.shown.draft?.outdated).toBe(true))
    body = 'Looks good'
    // The new head's read after the save answers only when the test says.
    let reread: () => void = () => undefined
    mocks.changeRequestReviewDraft.mockImplementationOnce(
      (_target: unknown, operation: ChangeRequestReviewDraftOperation) =>
        new Promise((resolve) => {
          reread = () => resolve(draftFor(headOf(operation), body))
        }),
    )
    await act(async () => {
      answer(draftFor(OLD_HEAD, 'Looks good'))
    })
    await waitFor(() => expect(mocks.changeRequestReviewDraft).toHaveBeenCalledTimes(4))
    expect(bodyWhenSaved).toBeUndefined()

    await act(async () => {
      reread()
    })
    await waitFor(() => expect(bodyWhenSaved).toBeDefined())

    // The save resolves once the shown head is read again, so the field can drop its typed text.
    expect(bodyWhenSaved).toBe('Looks good')
    await waitFor(() => expect(view.result.current.shown.draft?.body).toBe('Looks good'))
    expect(view.result.current.shown.draft?.comments[0]?.outdated).toBe(true)
    expect(view.result.current.shown.draft?.outdated).toBe(true)
  })
})
