import { NO_CHANGE_REQUEST_CAPABILITIES } from '@shared/types/change-request-driver'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { detailWith, file, host, ok, patch, readsOf, resetHost } from './code-tab-host'
import { renderTab } from './code-tab.test-harness'
import { draftChanges, release, resetWrites, writes, writesOf } from './code-tab-writes'

/*
 * The Code tab's review bar and its Submit review form (story 41). Each test names the production
 * line it was checked against: with that line broken, the test fails.
 */

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    readChangeRequest: (await import('./code-tab-host')).readChangeRequest,
    writeChangeRequest: (await import('./code-tab-writes')).writeChangeRequest,
    changeRequestReviewDraft: (await import('./code-tab-writes')).changeRequestReviewDraft,
    onSessionHostEvent: () => () => undefined,
    onSessionHostResyncRequired: () => () => undefined,
  }),
}))

vi.mock('@/features/diff-panel/components', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  DiffCodeView: (await import('./code-tab-host')).StubDiffCodeView,
}))

const APP = file('src/app.ts', 'modified', [2, 1])
const HEAD = 'aaaaaaaaaa'
const REVIEWING = {
  ...NO_CHANGE_REQUEST_CAPABILITIES,
  diff: true,
  lineComments: true,
  reviewVerdicts: ['comment', 'approve', 'request-changes'] as const,
}
const PERMISSIONS = {
  actions: [],
  mergeMethods: [],
  edit: false,
  comment: true,
  resolveThreads: false,
  reviewVerdicts: ['comment' as const],
  requestReviewers: false,
  labels: false,
}

beforeEach(() => {
  resetHost()
  resetWrites()
  host.pages.set(null, ok({ files: [APP], nextCursor: null }))
  host.patches.set(APP.path, patch(APP.path, '@@ -1 +1,2 @@\n-old\n+new\n+more'))
  writes.comments = [
    {
      id: 'c1',
      path: APP.path,
      line: 2,
      side: 'right',
      body: 'Rename',
      headCommit: HEAD,
      createdAt: 1,
      updatedAt: 1,
      outdated: false,
    },
  ]
})

async function openForm() {
  const review = await screen.findByRole('region', { name: 'Review' })
  await within(review).findByText(/^1 draft comment,/u)
  await userEvent.click(within(review).getByRole('button', { name: 'Submit review' }))
  return screen.getByRole('form', { name: 'Submit review' })
}

describe('Code tab review bar', () => {
  // Checked against `permissions === null || permissions.reviewVerdicts.includes(verdict)` in
  // use-code-review.ts, and `if (verdicts.length === 1 && only !== undefined)` in
  // ChangeRequestReviewForm.tsx `VerdictChoice`: one verdict is said, not offered as a choice.
  it('offers the verdicts the person may give, and every verdict where that is unknown', async () => {
    host.detail = detailWith(PERMISSIONS)
    const first = renderTab({ capabilities: REVIEWING })
    let form = await openForm()
    expect(await within(form).findByText('This review is a comment.')).toBeVisible()
    expect(within(form).queryByRole('radiogroup')).toBeNull()
    first.unmount()

    host.detail = detailWith(null)
    renderTab({ capabilities: REVIEWING })
    form = await openForm()

    expect(
      within(form)
        .getAllByRole('radio')
        .map((radio) => radio.textContent),
    ).toEqual(['Comment', 'Approve', 'Request changes'])
  })

  // Checked against `ONLY_VERDICT_TEXT` in ChangeRequestReviewForm.tsx.
  it('says what a review of the one other verdict the person may give will be', async () => {
    host.detail = detailWith({ ...PERMISSIONS, reviewVerdicts: ['approve'] })
    const first = renderTab({ capabilities: REVIEWING })
    expect(await within(await openForm()).findByText(/^This review approves the /u)).toBeVisible()
    first.unmount()

    host.detail = detailWith({ ...PERMISSIONS, reviewVerdicts: ['request-changes'] })
    renderTab({ capabilities: REVIEWING })
    expect(await within(await openForm()).findByText('This review requests changes.')).toBeVisible()
  })

  // Checked against `expectedHeadCommit: pin` in ChangeRequestReviewForm.tsx `submit`.
  it('submits the verdict, summary and comments pinned to the head, then clears the draft', async () => {
    writes.hold = true
    renderTab({ capabilities: REVIEWING })
    const form = await openForm()
    await userEvent.type(
      within(form).getByRole('textbox', { name: 'Review summary' }),
      'Looks good',
    )
    await userEvent.click(within(form).getByRole('radio', { name: 'Approve' }))

    await userEvent.click(within(form).getByRole('button', { name: 'Submit review' }))

    expect(within(form).getByRole('button', { name: /Submitting…/u })).toBeInTheDocument()
    expect(writesOf('submit-review')).toEqual([
      {
        action: 'submit-review',
        verdict: 'approve',
        body: 'Looks good',
        comments: [{ path: APP.path, line: 2, side: 'right', body: 'Rename' }],
        expectedHeadCommit: HEAD,
      },
    ])
    release()
    expect(await screen.findByText('Review submitted.')).toBeInTheDocument()
    expect(screen.queryByRole('form', { name: 'Submit review' })).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByText(/^No draft comments/u)).toBeInTheDocument())
  })

  // Checked against `.with('head-moved', () => ({ kind: 'head-moved' }))` in ChangeRequestReviewForm.tsx.
  it('keeps the drafts and the summary when the head moved, and offers the new commits', async () => {
    writes.writeAnswers.push({ status: 'head-moved', headCommit: 'bbbbbbbbbb', message: 'Moved.' })
    renderTab({ capabilities: REVIEWING })
    const form = await openForm()
    const summary = within(form).getByRole('textbox', { name: 'Review summary' })
    await userEvent.type(summary, 'Keep this')

    await userEvent.click(within(form).getByRole('button', { name: 'Submit review' }))

    const notice = await within(form).findByRole('alert')
    expect(notice).toHaveTextContent('has new commits, so the review was not sent')
    expect(summary).toHaveValue('Keep this')
    expect(screen.getByText(/^1 draft comment,/u)).toBeInTheDocument()
    const filesRead = readsOf('files').length
    await userEvent.click(within(notice).getByRole('button', { name: 'Load new commits' }))
    await waitFor(() => expect(readsOf('files').length).toBeGreaterThan(filesRead))
  })

  // Checked against `answer.kind === 'head-moved' && answer.pin !== pin` in ChangeRequestReviewForm.tsx.
  it('drops the new-commits alert once the new commits are loaded, keeping the summary', async () => {
    writes.writeAnswers.push({ status: 'head-moved', headCommit: 'bbbbbbbbbb', message: 'Moved.' })
    const { rerenderTab, props } = renderTab({ capabilities: REVIEWING })
    const form = await openForm()
    const summary = within(form).getByRole('textbox', { name: 'Review summary' })
    await userEvent.type(summary, 'Keep this')
    await userEvent.click(within(form).getByRole('button', { name: 'Submit review' }))
    const notice = await within(form).findByRole('alert')

    rerenderTab({ headCommit: 'bbbbbbbbbb', capabilities: props.capabilities })
    await userEvent.click(within(notice).getByRole('button', { name: 'Load new commits' }))

    await waitFor(() => expect(within(form).queryByRole('alert')).toBeNull())
    expect(summary).toHaveValue('Keep this')
  })

  // Checked against `.with('refused', 'failed', ...)` in ChangeRequestReviewForm.tsx `answerOf`.
  it('shows a refusal beside the form and keeps it open', async () => {
    writes.writeAnswers.push({
      status: 'refused',
      code: 'forbidden',
      message: 'You cannot approve your own pull request.',
    })
    renderTab({ capabilities: REVIEWING })
    const form = await openForm()

    await userEvent.click(within(form).getByRole('button', { name: 'Submit review' }))

    expect(await within(form).findByRole('alert')).toHaveTextContent(
      'You cannot approve your own pull request.',
    )
    expect(screen.getByRole('form', { name: 'Submit review' })).toBeInTheDocument()
    expect(screen.queryByText('Review submitted.')).not.toBeInTheDocument()
  })

  // Checked against `if (verdicts.length === 0 && drafts.comments.length === 0) return null` in ChangeRequestReviewBar.tsx.
  it('shows no bar where the host takes no review', async () => {
    writes.comments = []
    renderTab({ capabilities: { ...REVIEWING, lineComments: false, reviewVerdicts: [] } })

    expect(await screen.findByTestId('diff')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Review' })).not.toBeInTheDocument()
  })

  // Checked against `open || drafts.comments.length > 0 ? allowedVerdicts : []` in use-code-review.ts.
  it('offers no review on a merged request with no drafts', async () => {
    writes.comments = []
    host.detail = detailWith(null, 'merged')
    renderTab({ capabilities: REVIEWING })

    expect(await screen.findByTestId('diff')).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Review' })).not.toBeInTheDocument(),
    )
  })

  // Checked against `if (result.status === 'saved') return true` and, for the second Cancel,
  // `saving.current = null` in ChangeRequestReviewForm.tsx `keepBody`.
  it('keeps the form open with the summary and the reason when the draft refuses it, and tries again', async () => {
    const refusal = {
      status: 'refused' as const,
      reason: 'too-long' as const,
      message: 'Too long.',
    }
    writes.draftAnswers.push(refusal)
    renderTab({ capabilities: REVIEWING })
    const form = await openForm()
    const summary = within(form).getByRole('textbox', { name: 'Review summary' })
    await userEvent.type(summary, 'A long summary')

    await userEvent.click(within(form).getByRole('button', { name: 'Cancel' }))

    expect(await within(form).findByRole('alert')).toHaveTextContent(
      'Your summary was not saved. Too long.',
    )
    expect(screen.getByRole('form', { name: 'Submit review' })).toBe(form)
    expect(summary).toHaveValue('A long summary')

    await userEvent.click(within(form).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('form', { name: 'Submit review' })).toBeNull())
    expect(writes.body).toBe('A long summary')
  })

  // Checked against `if (saving.current?.text === typed) return saving.current.kept` in
  // ChangeRequestReviewForm.tsx `keepBody`: Cancel's blur and its click once saved it twice.
  it('saves the summary once on Cancel, and closes the form', async () => {
    renderTab({ capabilities: REVIEWING })
    const form = await openForm()
    await userEvent.type(
      within(form).getByRole('textbox', { name: 'Review summary' }),
      'Looks good',
    )

    await userEvent.click(within(form).getByRole('button', { name: 'Cancel' }))

    await waitFor(() => expect(screen.queryByRole('form', { name: 'Submit review' })).toBeNull())
    expect(draftChanges().filter((change) => change.op === 'set-body')).toEqual([
      expect.objectContaining({ op: 'set-body', body: 'Looks good' }),
    ])
  })

  // Checked against `summary={{ typed, onType: setTyped }}` in ChangeRequestReviewBar.tsx.
  it('keeps a summary the draft has not taken when the form closes and opens again', async () => {
    const refusal = {
      status: 'refused' as const,
      reason: 'too-long' as const,
      message: 'Too long.',
    }
    writes.draftAnswers.push(refusal)
    renderTab({ capabilities: REVIEWING })
    const form = await openForm()
    await userEvent.type(within(form).getByRole('textbox', { name: 'Review summary' }), 'Typed')
    const review = screen.getByRole('region', { name: 'Review' })

    await userEvent.click(
      within(review).getByRole('button', { name: 'Submit review', expanded: true }),
    )
    expect(screen.queryByRole('form', { name: 'Submit review' })).toBeNull()
    await userEvent.click(within(review).getByRole('button', { name: 'Submit review' }))

    expect(screen.getByRole('textbox', { name: 'Review summary' })).toHaveValue('Typed')
    expect(writes.body).toBe('')
  })
})
