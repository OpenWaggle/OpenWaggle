import { NO_CHANGE_REQUEST_CAPABILITIES } from '@shared/types/change-request-driver'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { changeRequestPageKeys } from '@/queries/change-request-page-keys'
import { file, host, ok, patch, resetHost } from './code-tab-host'
import { renderTab } from './code-tab.test-harness'
import { draftChanges, release, resetWrites, writes } from './code-tab-writes'

/*
 * The summary of the Code tab's Submit review form (story 41): saved in the draft on blur and on
 * Cancel, kept while the draft refuses it, and given back to the draft once saved. Each test names
 * the production line it was checked against: with that line broken, the test fails.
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

describe('Code tab review summary', () => {
  // Checked against `return true` after a saved answer and, for the second Cancel,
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

  // Checked against `onType((current) => (current === text ? null : current))` in
  // ChangeRequestReviewForm.tsx `keepBody`: a saved summary stayed typed in the bar.
  it('shows and keeps a summary another window saved after this one saved its own', async () => {
    const { client } = renderTab({ capabilities: REVIEWING })
    const form = await openForm()
    await userEvent.type(within(form).getByRole('textbox', { name: 'Review summary' }), 'Mine')
    await userEvent.click(within(form).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('form', { name: 'Submit review' })).toBeNull())

    writes.body = 'Theirs'
    await client.invalidateQueries({ queryKey: changeRequestPageKeys.reviewDrafts })
    const review = screen.getByRole('region', { name: 'Review' })
    await userEvent.click(within(review).getByRole('button', { name: 'Submit review' }))
    const summary = screen.getByRole('textbox', { name: 'Review summary' })
    await userEvent.click(summary)
    await userEvent.tab()

    expect(summary).toHaveValue('Theirs')
    expect(draftChanges().filter((change) => change.op === 'set-body')).toHaveLength(1)
    expect(writes.body).toBe('Theirs')
  })

  // Checked against `current === text ? null : current` in ChangeRequestReviewForm.tsx `keepBody`.
  it('keeps text typed while the summary saves, and saves it on the next blur', async () => {
    renderTab({ capabilities: REVIEWING })
    const form = await openForm()
    const summary = within(form).getByRole('textbox', { name: 'Review summary' })
    await userEvent.type(summary, 'Mine')
    writes.holdDrafts = true
    await userEvent.tab()
    writes.holdDrafts = false
    await userEvent.type(summary, ' too')

    release()
    await waitFor(() => expect(writes.body).toBe('Mine'))
    expect(summary).toHaveValue('Mine too')
    await userEvent.tab()

    await waitFor(() => expect(writes.body).toBe('Mine too'))
  })
})
