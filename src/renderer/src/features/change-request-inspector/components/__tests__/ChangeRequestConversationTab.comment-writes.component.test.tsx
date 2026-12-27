import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ChangeRequestComment } from '@shared/types/change-request-conversation'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { ChangeRequestConversationTab } from '../ChangeRequestConversationTab'
import { ALL_WRITES, CONTEXT, REFUSED, WRITABLE_ACTIVITY } from './conversation-write-fixtures'
import {
  answerReads,
  inspectorApi,
  pageDetail,
  REQUEST_URL,
  resetInspectorApi,
} from './inspector-fixtures'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('./inspector-fixtures')).inspectorApi,
}))

function showConversation() {
  return renderWithQueryClient(<ChangeRequestConversationTab url={REQUEST_URL} context={CONTEXT} />)
}

function writes() {
  return inspectorApi.writeChangeRequest.mock.calls.map((call) => call[1])
}

describe('the Conversation tab’s comment writes', () => {
  beforeEach(() => {
    resetInspectorApi()
    answerReads({
      conversation: { ok: true, value: WRITABLE_ACTIVITY },
      detail: pageDetail(ALL_WRITES),
    })
  })

  it('leaves a comment with Mod+Enter, while Enter only adds a line', async () => {
    const user = userEvent.setup()
    showConversation()
    const field = await screen.findByRole('textbox', { name: 'Comment on this pull request' })

    await user.type(field, 'First line{Enter}second')
    expect(writes()).toEqual([])
    expect(field).toHaveValue('First line\nsecond')

    await user.keyboard('{Meta>}{Enter}{/Meta}')
    await waitFor(() =>
      expect(writes()).toEqual([{ action: 'comment', body: 'First line\nsecond' }]),
    )
    await waitFor(() => expect(field).toHaveValue(''))
  })

  it('shows a refusal beside Comment, tied to the field, and keeps the text', async () => {
    const user = userEvent.setup()
    inspectorApi.writeChangeRequest.mockResolvedValue(REFUSED)
    showConversation()
    const field = await screen.findByRole('textbox', { name: 'Comment on this pull request' })

    await user.type(field, 'Please keep me')
    await user.click(screen.getByRole('button', { name: 'Comment' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(REFUSED.status === 'refused' ? REFUSED.message : '')
    expect(field).toHaveValue('Please keep me')
    expect(field).toHaveAttribute('aria-describedby', alert.id)
    expect(field).toHaveAttribute('aria-invalid', 'true')
  })

  it('says nothing when the person cancels, and keeps the text', async () => {
    const user = userEvent.setup()
    inspectorApi.writeChangeRequest.mockResolvedValue({ status: 'cancelled', message: 'No.' })
    showConversation()
    const field = await screen.findByRole('textbox', { name: 'Comment on this pull request' })

    await user.type(field, 'Maybe later')
    await user.click(screen.getByRole('button', { name: 'Comment' }))

    await waitFor(() => expect(writes()).toHaveLength(1))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(field).toHaveValue('Maybe later')
  })

  it('edits only the person’s own comment; Escape leaves the edit and focuses Edit', async () => {
    const user = userEvent.setup()
    showConversation()
    const edits = await screen.findAllByRole('button', { name: 'Edit this comment' })
    expect(edits).toHaveLength(1)
    const [edit] = edits
    if (edit === undefined) throw new Error('No Edit button.')

    await user.click(edit)
    const field = screen.getByRole('textbox', { name: 'Edit this comment' })
    expect(field).toHaveFocus()
    expect(field).toHaveValue('My own note')
    await user.type(field, ', changed')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('textbox', { name: 'Edit this comment' })).toBeNull()
    expect(edit).toHaveFocus()
    expect(writes()).toEqual([])

    await user.click(edit)
    await user.type(screen.getByRole('textbox', { name: 'Edit this comment' }), ' again')
    await user.keyboard('{Control>}{Enter}{/Control}')
    await waitFor(() =>
      expect(writes()).toEqual([
        { action: 'edit-comment', commentId: 'c1', kind: 'comment', body: 'My own note again' },
      ]),
    )
    await waitFor(() =>
      expect(screen.queryByRole('textbox', { name: 'Edit this comment' })).toBeNull(),
    )
    expect(edit).toHaveFocus()
  })

  it('keeps the edited text and says why when the host refuses the edit', async () => {
    const user = userEvent.setup()
    inspectorApi.writeChangeRequest.mockResolvedValue(REFUSED)
    showConversation()
    await user.click(await screen.findByRole('button', { name: 'Edit this comment' }))
    const field = screen.getByRole('textbox', { name: 'Edit this comment' })

    // Typed straight away, without a click: the edit opens with the caret after the text.
    expect(field).toHaveFocus()
    await user.keyboard('!')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(field).toHaveValue('My own note!')
  })

  it('offers no write the host does not take, and still shows the reaction counts', async () => {
    answerReads({
      conversation: { ok: true, value: WRITABLE_ACTIVITY },
      detail: pageDetail({}),
    })
    showConversation()
    const own = (await screen.findByText('My own note')).closest('article')
    if (!(own instanceof HTMLElement)) throw new Error('No comment.')

    expect(within(own).getByRole('img', { name: 'Thumbs up, 2' })).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Edit this comment' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Add a reaction' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Reply' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Resolve' })).toBeNull()
  })

  it('draws no reaction button on an entry that takes none, and no empty row for it', async () => {
    const approval: ChangeRequestComment = {
      id: 'gitlab-approval:mkoval',
      kind: 'review',
      author: { login: 'mkoval' },
      body: '',
      createdAt: '2026-12-22T12:00:00Z',
      editedAt: null,
      url: null,
      reviewVerdict: 'approve',
      viewerCanEdit: false,
      viewerCanReact: false,
    }
    answerReads({
      conversation: {
        ok: true,
        value: {
          ...WRITABLE_ACTIVITY,
          conversation: [...WRITABLE_ACTIVITY.conversation, approval],
        },
      },
      detail: pageDetail(ALL_WRITES),
    })
    showConversation()
    const card = (await screen.findByText('Approved')).closest('article')
    const other = screen.getByText('Their note').closest('article')
    if (!(card instanceof HTMLElement) || !(other instanceof HTMLElement)) {
      throw new Error('No entry.')
    }

    expect(within(other).getByRole('button', { name: 'Add a reaction' })).toBeInTheDocument()
    expect(within(card).queryByRole('button', { name: 'Add a reaction' })).toBeNull()
    expect(card.children).toHaveLength(1)
  })
})
