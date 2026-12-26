import { NO_CHANGE_REQUEST_CAPABILITIES } from '@shared/types/change-request-driver'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { file, host, ok, patch, resetHost } from './code-tab-host'
import { renderTab } from './code-tab.test-harness'
import { draftChanges, resetWrites } from './code-tab-writes'

/*
 * The Code tab's line-comment composer and the keys it owns. Each test names the production line
 * it was checked against: with that line broken, the test fails.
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
const WRITING = { ...NO_CHANGE_REQUEST_CAPABILITIES, diff: true, lineComments: true }
/** What reaches the document: the page's Escape listens there. */
const documentKeys = vi.fn()

beforeEach(() => {
  resetHost()
  resetWrites()
  host.pages.set(null, ok({ files: [APP], nextCursor: null }))
  host.patches.set(APP.path, patch(APP.path, '@@ -1 +1,2 @@\n-old\n+new\n+more'))
  documentKeys.mockClear()
  document.addEventListener('keydown', documentKeys)
})

afterEach(() => document.removeEventListener('keydown', documentKeys))

async function openComposer() {
  await userEvent.click(await screen.findByRole('button', { name: 'Select lines 1 to 2' }))
  return screen.getByRole('textbox', { name: 'Comment on lines 1–2' })
}

describe('Code tab line-comment composer', () => {
  // Checked against `event.stopPropagation()` in ChangeRequestDraftComment.tsx `DraftComposer`.
  it('takes its own Escape: it closes and the page never sees the key', async () => {
    renderTab({ capabilities: WRITING })
    const field = await openComposer()
    await userEvent.type(field, 'Half')
    documentKeys.mockClear()

    fireEvent.keyDown(field, { key: 'Escape' })

    expect(screen.queryByRole('textbox', { name: /Comment on/u })).toBeNull()
    expect(documentKeys).not.toHaveBeenCalled()
    expect(draftChanges()).toEqual([])
  })

  // Checked against `CARD_CLASS` in ChangeRequestDraftComment.tsx: the surface once stopped 4rem
  // short of the row, at a width of its own, and read in the code's monospace type.
  it('fills the row the diff gives it, in the app’s type', async () => {
    renderTab({ capabilities: WRITING })
    const card = (await openComposer()).closest('div.flex-col')

    expect(card).toHaveClass('w-full', 'font-sans')
    expect(card).not.toHaveAttribute('style')
  })

  // Checked against `if (event.nativeEvent.isComposing) return` in shared/lib/composer-keys.ts.
  it('leaves Enter and Escape to an input method while it composes', async () => {
    renderTab({ capabilities: WRITING })
    const field = await openComposer()
    await userEvent.type(field, 'にほん')

    fireEvent.keyDown(field, { key: 'Enter', metaKey: true, isComposing: true })
    fireEvent.keyDown(field, { key: 'Escape', isComposing: true })

    expect(field).toBeInTheDocument()
    expect(field).toHaveValue('にほん')
    expect(draftChanges()).toEqual([])
    fireEvent.keyDown(field, { key: 'Enter', metaKey: true })
    await waitFor(() => expect(draftChanges()).toHaveLength(1))
  })

  // Checked against `moved !== null` in use-review-drafts.ts `save`, `drafts.moved === null` in
  // ChangeRequestDraftComment.tsx `draftReview`, and its `aria-describedby={moved ? reasonId …}`.
  it('keeps a comment written before Load new commits off the new lines until it is placed again', async () => {
    const { rerenderTab, props } = renderTab({ capabilities: WRITING })
    await userEvent.type(await openComposer(), 'Half')
    rerenderTab({ headCommit: 'bbbbbbbbbb', capabilities: props.capabilities })
    const [load] = screen.getAllByRole('button', { name: 'Load new commits' })
    if (load === undefined) throw new Error('expected Load new commits')
    await userEvent.click(load)
    await waitFor(() => expect(screen.queryByText(/has new commits/u)).toBeNull())

    const moved = await screen.findByRole('textbox', {
      name: 'Comment on the previous commits, lines 1–2 of src/app.ts',
    })
    expect(moved).toHaveValue('Half')
    expect(screen.queryByRole('textbox', { name: 'Comment on lines 1–2' })).toBeNull()
    const add = screen.getByRole('button', { name: 'Add to review' })
    expect(add).toHaveAttribute('aria-disabled', 'true')
    expect(add).toHaveAccessibleDescription(
      'Its lines were on the previous commits. Select lines in the new ones to add it.',
    )
    expect(add).toHaveClass('aria-disabled:text-text-tertiary', 'aria-disabled:hover:bg-bg')
    await userEvent.click(add)
    fireEvent.keyDown(moved, { key: 'Enter', metaKey: true })
    expect(draftChanges()).toEqual([])

    // Placed again on the new commits, it keeps its text and saves on the new head.
    const placed = await openComposer()
    expect(placed).toHaveValue('Half')
    expect(screen.queryByRole('button', { name: 'Discard' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Add to review' }))
    expect(draftChanges()).toEqual([
      expect.objectContaining({
        comment: expect.objectContaining({ line: 2, startLine: 1, headCommit: 'bbbbbbbbbb' }),
      }),
    ])
  })

  // Checked against `if (editor.text.trim() === '') return { state: CLOSED` in use-review-drafts.ts.
  it('closes an empty composer on Load new commits, and Discard drops a written one', async () => {
    const { rerenderTab, props } = renderTab({ capabilities: WRITING })
    await openComposer()
    rerenderTab({ headCommit: 'bbbbbbbbbb', capabilities: props.capabilities })
    const [load] = screen.getAllByRole('button', { name: 'Load new commits' })
    if (load === undefined) throw new Error('expected Load new commits')
    await userEvent.click(load)

    await waitFor(() => expect(screen.queryByText(/has new commits/u)).toBeNull())
    expect(screen.queryByRole('textbox', { name: /Comment on/u })).toBeNull()

    await userEvent.type(await openComposer(), 'Kept')
    rerenderTab({ headCommit: 'cccccccccc', capabilities: props.capabilities })
    const [again] = screen.getAllByRole('button', { name: 'Load new commits' })
    if (again === undefined) throw new Error('expected Load new commits')
    await userEvent.click(again)
    await userEvent.click(await screen.findByRole('button', { name: 'Discard' }))

    expect(screen.queryByRole('textbox', { name: /Comment on/u })).toBeNull()
    expect(draftChanges()).toEqual([])
  })
})
