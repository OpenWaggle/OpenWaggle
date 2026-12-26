import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { ChangeRequestConversationTab } from '../ChangeRequestConversationTab'
import {
  ALL_WRITES,
  CONTEXT,
  heldWrite,
  REFUSED,
  WRITABLE_ACTIVITY,
} from './conversation-write-fixtures'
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

async function ownComment() {
  const article = (await screen.findByText('My own note')).closest('article')
  if (!(article instanceof HTMLElement)) throw new Error('No comment.')
  return within(article)
}

describe('the Conversation tab’s thread and reaction writes', () => {
  beforeEach(() => {
    resetInspectorApi()
    answerReads({
      conversation: { ok: true, value: WRITABLE_ACTIVITY },
      detail: pageDetail(ALL_WRITES),
    })
  })

  it('replies to a thread and gives focus back to Reply once sent', async () => {
    const user = userEvent.setup()
    showConversation()
    const reply = await screen.findByRole('button', { name: 'Reply' })

    await user.click(reply)
    const field = screen.getByRole('textbox', { name: 'Reply to this thread' })
    expect(field).toHaveFocus()
    await user.type(field, 'Yes, it is kept.')
    await user.keyboard('{Meta>}{Enter}{/Meta}')

    await waitFor(() =>
      expect(writes()).toEqual([{ action: 'reply', threadId: 't1', body: 'Yes, it is kept.' }]),
    )
    await waitFor(() =>
      expect(screen.queryByRole('textbox', { name: 'Reply to this thread' })).toBeNull(),
    )
    expect(reply).toHaveFocus()
  })

  it('keeps a refused reply open with its text and the host’s sentence', async () => {
    const user = userEvent.setup()
    inspectorApi.writeChangeRequest.mockResolvedValue(REFUSED)
    showConversation()
    await user.click(await screen.findByRole('button', { name: 'Reply' }))
    const field = screen.getByRole('textbox', { name: 'Reply to this thread' })

    await user.type(field, 'Kept text')
    await user.click(
      within(field.parentElement ?? document.body).getByRole('button', { name: 'Reply' }),
    )

    expect(await screen.findByRole('alert')).toHaveTextContent('cannot write')
    expect(field).toHaveValue('Kept text')
  })

  it('shows Resolve pending, then the failure beside it', async () => {
    const user = userEvent.setup()
    const held = heldWrite()
    inspectorApi.writeChangeRequest.mockReturnValue(held.promise)
    showConversation()
    const resolve = await screen.findByRole('button', { name: 'Resolve' })

    await user.click(resolve)
    expect(resolve).toHaveTextContent('Resolving…')
    expect(resolve).toHaveAttribute('aria-disabled', 'true')
    expect(writes()).toEqual([{ action: 'resolve-thread', threadId: 't1', resolved: true }])

    held.answer({ status: 'failed', code: 'unknown', message: 'GitHub did not answer.' })
    expect(await screen.findByRole('alert')).toHaveTextContent('GitHub did not answer.')
    expect(resolve).toHaveTextContent('Resolve')
  })

  it('counts a reaction at once and takes it back when the host refuses it', async () => {
    const user = userEvent.setup()
    const held = heldWrite()
    inspectorApi.writeChangeRequest.mockReturnValue(held.promise)
    showConversation()
    const own = await ownComment()

    await user.click(own.getByRole('button', { name: 'Thumbs up, 2' }))
    const raised = own.getByRole('button', { name: 'Thumbs up, 3' })
    expect(raised).toHaveAttribute('aria-pressed', 'true')
    expect(writes()).toEqual([
      { action: 'react', subjectId: 'c1', content: 'thumbs-up', reacted: true },
    ])

    held.answer(REFUSED)
    expect(await own.findByRole('button', { name: 'Thumbs up, 2' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    expect(own.getByRole('alert')).toHaveTextContent('cannot write')
  })

  it('picks one of the eight reactions from the picker', async () => {
    const user = userEvent.setup()
    showConversation()
    const own = await ownComment()

    await user.click(own.getByRole('button', { name: 'Add a reaction' }))
    const menu = screen.getByRole('menu', { name: 'Reactions' })
    expect(within(menu).getAllByRole('menuitemcheckbox')).toHaveLength(8)
    await user.click(within(menu).getByRole('menuitemcheckbox', { name: 'Rocket' }))

    expect(own.getByRole('button', { name: 'Rocket, 1' })).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() =>
      expect(writes()).toEqual([
        { action: 'react', subjectId: 'c1', content: 'rocket', reacted: true },
      ]),
    )
  })
})
