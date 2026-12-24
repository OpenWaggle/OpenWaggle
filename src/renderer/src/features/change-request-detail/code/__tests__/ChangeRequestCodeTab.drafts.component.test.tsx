import { NO_CHANGE_REQUEST_CAPABILITIES } from '@shared/types/change-request-driver'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { file, host, ok, patch, resetHost } from './code-tab-host'
import { renderTab } from './code-tab.test-harness'
import { draftChanges, release, resetWrites, writes, writesOf } from './code-tab-writes'

/*
 * The Code tab's Viewed boxes (story 42) and draft line comments (story 41). Each test names the
 * production line it was checked against: with that line broken, the test fails.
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
const WRITING = {
  ...NO_CHANGE_REQUEST_CAPABILITIES,
  diff: true,
  viewedFilesOnHost: true,
  lineComments: true,
}

function savedComment(line: number, body: string, headCommit = HEAD) {
  return { id: `c${String(line)}`, path: APP.path, line, side: 'right' as const, body, headCommit }
}

beforeEach(() => {
  resetHost()
  resetWrites()
  host.pages.set(null, ok({ files: [APP], nextCursor: null }))
  // The new side shows lines 1 and 2.
  host.patches.set(APP.path, patch(APP.path, '@@ -1 +1,2 @@\n-old\n+new\n+more'))
  host.viewed = ok({ files: [{ path: APP.path, viewed: true }], truncated: false })
})

function viewedBox() {
  return screen.findByRole('checkbox', { name: 'Viewed' })
}

describe('Code tab Viewed boxes', () => {
  // Checked against `setChanges(... change)` in use-viewed-files.ts `toggle`.
  it('unmarks a file at once and writes the change to the host', async () => {
    renderTab()
    const box = await viewedBox()
    expect(box).toBeChecked()
    expect(screen.getByText('· 1 viewed')).toBeInTheDocument()
    host.viewed = ok({ files: [{ path: APP.path, viewed: false }], truncated: false })
    writes.hold = true

    await userEvent.click(box)

    expect(box).not.toBeChecked()
    expect(writesOf('set-viewed-files')).toEqual([
      { action: 'set-viewed-files', files: [{ path: APP.path, viewed: false }] },
    ])
    release()
    await waitFor(() => expect(box).not.toBeChecked())
    expect(screen.queryByText('· 1 viewed')).not.toBeInTheDocument()
  })

  // Checked against `without(current, path)` in use-viewed-files.ts `settle`.
  it('rolls a refused change back and says why beside the box', async () => {
    writes.writeAnswers.push({ status: 'refused', code: 'forbidden', message: 'Not allowed here.' })
    renderTab()
    const box = await viewedBox()

    await userEvent.click(box)

    expect(await screen.findByRole('alert')).toHaveTextContent('Not allowed here.')
    expect(box).toBeChecked()
  })

  // Checked against `latest.current.get(path) !== change.sequence` in use-viewed-files.ts.
  it('ends where the person left it when an unmark and a mark cross', async () => {
    writes.writeAnswers.push(
      { status: 'failed', code: 'rate-limited', message: 'The first write failed.' },
      { status: 'done', detail: null },
    )
    writes.hold = true
    renderTab()
    const box = await viewedBox()

    await userEvent.click(box)
    await userEvent.click(box)
    release()

    await waitFor(() => expect(writesOf('set-viewed-files')).toHaveLength(2))
    expect(box).toBeChecked()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('Code tab draft line comments', () => {
  // Checked against `...(location.line < end ? { startLine: location.line } : {})` in draft-lines.ts.
  it('adds a draft comment on a selected range, pinned to the head', async () => {
    renderTab({ capabilities: WRITING })
    await userEvent.click(await screen.findByRole('button', { name: 'Select lines 1 to 2' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Comment on lines 1–2' }), 'Rename')

    await userEvent.click(screen.getByRole('button', { name: 'Add to review' }))

    expect(await screen.findByText('Rename')).toBeInTheDocument()
    expect(draftChanges()).toEqual([
      {
        op: 'save-comment',
        comment: {
          path: APP.path,
          line: 2,
          startLine: 1,
          side: 'right',
          body: 'Rename',
          headCommit: HEAD,
        },
        headCommit: HEAD,
      },
    ])
    expect(screen.queryByRole('textbox', { name: /Comment on/u })).not.toBeInTheDocument()
  })

  // Checked against `result.status === 'saved' ? CLOSED : ...` in use-review-drafts.ts `saved`.
  it('keeps the typed text when the Host refuses the comment', async () => {
    writes.draftAnswers.push({ status: 'refused', reason: 'too-long', message: 'Too long.' })
    renderTab({ capabilities: WRITING })
    await userEvent.click(await screen.findByRole('button', { name: 'Select lines 1 to 2' }))
    const field = screen.getByRole('textbox', { name: 'Comment on lines 1–2' })
    await userEvent.type(field, 'Keep me')

    await userEvent.click(screen.getByRole('button', { name: 'Add to review' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Too long.')
    expect(field).toHaveValue('Keep me')
  })

  // Checked against `id: comment.id` in use-review-drafts.ts `fieldsOf`.
  it('edits and deletes a draft comment', async () => {
    writes.comments = [{ ...savedComment(2, 'First'), createdAt: 1, updatedAt: 1, outdated: false }]
    renderTab({ capabilities: WRITING })
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }))
    const field = screen.getByRole('textbox', { name: 'Comment on line 2' })
    await userEvent.clear(field)
    await userEvent.type(field, 'Second')
    await userEvent.click(screen.getByRole('button', { name: 'Save comment' }))
    expect(await screen.findByText('Second')).toBeInTheDocument()
    expect(writes.comments.map((comment) => comment.body)).toEqual(['Second'])

    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))

    await waitFor(() => expect(screen.queryByText('Second')).not.toBeInTheDocument())
    expect(writes.comments).toEqual([])
  })

  // Checked against `side.has(firstLine(comment)) && side.has(comment.line)` in draft-lines.ts.
  it('lists a comment whose line is gone as outdated, and keeps it', async () => {
    writes.comments = [
      { ...savedComment(2, 'Still here'), createdAt: 1, updatedAt: 1, outdated: false },
      { ...savedComment(9, 'Line gone'), createdAt: 1, updatedAt: 1, outdated: false },
    ]
    renderTab({ capabilities: { ...WRITING, reviewVerdicts: ['comment'] } })
    expect(await screen.findByText('Still here')).toBeInTheDocument()
    const review = screen.getByRole('region', { name: 'Review' })
    expect(within(review).getByText(/^1 draft comment,/u)).toBeInTheDocument()

    await userEvent.click(within(review).getByRole('button', { name: '1 outdated comment' }))

    const outdated = screen.getByRole('list', { name: 'Outdated comments' })
    expect(within(outdated).getByText('Line gone')).toBeInTheDocument()
    expect(within(outdated).getByText(`${APP.path} · line 9`)).toBeInTheDocument()
    expect(screen.getAllByTestId('annotation')).toHaveLength(1)
  })

  // Checked against `drafts.refusal === null` in use-code-review.ts `lineComments`.
  it('reads only where the Host refuses the draft, and says why', async () => {
    writes.readRefusal = { status: 'refused', reason: 'unsupported-request', message: 'Not ready.' }
    renderTab({ capabilities: { ...WRITING, reviewVerdicts: ['comment'] } })

    const review = await screen.findByRole('region', { name: 'Review' })
    await waitFor(() => expect(review).toHaveTextContent('Not ready.'))
    expect(await screen.findByTestId('diff')).toHaveAttribute('data-line-selection', 'false')
    expect(screen.queryByRole('button', { name: 'Select lines 1 to 2' })).not.toBeInTheDocument()
  })
})
