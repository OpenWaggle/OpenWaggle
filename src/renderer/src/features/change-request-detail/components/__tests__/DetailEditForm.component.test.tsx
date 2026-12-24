import type { ChangeRequestWriteResult } from '@shared/types/change-request-write'
import { QueryClientProvider } from '@tanstack/react-query'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createRendererQueryClient } from '@/queries/query-client'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { ChangeRequestDetail } from '../ChangeRequestDetail'
import { answerSectionWith, EDITABLE_PAGE_DETAIL, REQUEST_URL } from './detail-fixtures'

const NUMBER = `#${String(EDITABLE_PAGE_DETAIL.detail.number)}`

const mocks = vi.hoisted(() => ({
  readChangeRequest: vi.fn(),
  writeChangeRequest: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    readChangeRequest: mocks.readChangeRequest,
    writeChangeRequest: mocks.writeChangeRequest,
  }),
}))

const DONE: ChangeRequestWriteResult = { status: 'done', detail: null }

beforeEach(() => {
  vi.clearAllMocks()
  mocks.readChangeRequest.mockImplementation(answerSectionWith(EDITABLE_PAGE_DETAIL))
  mocks.writeChangeRequest.mockResolvedValue(DONE)
})

async function openEditForm() {
  const user = userEvent.setup()
  await renderInMemoryRouter(
    <QueryClientProvider client={createRendererQueryClient()}>
      <ChangeRequestDetail
        url={REQUEST_URL}
        onClose={vi.fn()}
        listHidden={false}
        onToggleList={vi.fn()}
      />
    </QueryClientProvider>,
  )
  const edit = await screen.findByRole('button', { name: 'Edit title and description' })
  await user.click(edit)
  const form = screen.getByRole('form', { name: `Edit pull request ${NUMBER}` })
  return { user, form, title: within(form).getByRole('textbox', { name: 'Title' }) }
}

describe('DetailEditForm', () => {
  it('saves only what changed with Mod+Enter, then closes and focuses the title', async () => {
    const { user, form, title } = await openEditForm()

    expect(title).toHaveFocus()
    // The caret at the start, so a long title shows its beginning.
    expect(title).toHaveProperty('selectionStart', 0)
    expect(within(form).getByRole('textbox', { name: 'Base branch' })).toHaveValue('main')
    await user.clear(title)
    await user.type(title, 'Host: bound every glab call')
    await user.type(within(form).getByRole('textbox', { name: 'Description' }), ' Tested.')
    await user.keyboard('{Meta>}{Enter}{/Meta}')

    expect(mocks.writeChangeRequest).toHaveBeenCalledWith(
      { url: REQUEST_URL },
      {
        action: 'update',
        title: 'Host: bound every glab call',
        body: 'Every `glab api` call now runs under the one-minute limit. Tested.',
      },
    )
    await waitFor(() => expect(screen.queryByRole('form')).not.toBeInTheDocument())
    expect(screen.getByRole('heading', { name: /Host: bound glab api calls/u })).toHaveFocus()
  })

  it.each([
    {
      answer: {
        status: 'refused',
        code: 'forbidden',
        message: 'GitHub refused: you cannot edit this pull request.',
      } satisfies ChangeRequestWriteResult,
      alert: 'GitHub refused: you cannot edit this pull request.',
    },
    {
      answer: { status: 'cancelled', message: 'Cancelled.' } satisfies ChangeRequestWriteResult,
      alert: null,
    },
  ])('keeps the typed text after a $answer.status write', async ({ answer, alert }) => {
    mocks.writeChangeRequest.mockResolvedValue(answer)
    const { user, form, title } = await openEditForm()

    await user.clear(title)
    await user.type(title, 'A better title')
    await user.click(within(form).getByRole('button', { name: /^Save/u }))

    await waitFor(() => expect(mocks.writeChangeRequest).toHaveBeenCalledOnce())
    if (alert === null) expect(within(form).queryByRole('alert')).not.toBeInTheDocument()
    else expect(await within(form).findByRole('alert')).toHaveTextContent(alert)
    expect(title).toHaveValue('A better title')
  })

  it('closes on Escape without writing and gives focus back to Edit', async () => {
    const { user, title } = await openEditForm()

    await user.type(title, ' draft')
    await user.keyboard('{Escape}')

    expect(screen.queryByRole('form')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Edit title and description' })).toHaveFocus()
    expect(mocks.writeChangeRequest).not.toHaveBeenCalled()
  })

  it("takes the header's place at its height, and gives the header back on Cancel", async () => {
    // jsdom lays nothing out: the header says it was 220px tall when Edit was pressed.
    const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(220)
    const { user, form } = await openEditForm()
    const header = form.closest('header')

    expect(header).toHaveStyle({ minHeight: '220px' })
    expect(screen.queryByRole('button', { name: /on GitHub/u })).not.toBeInTheDocument()

    await user.click(within(form).getByRole('button', { name: 'Cancel' }))

    expect(header).not.toHaveStyle({ minHeight: '220px' })
    expect(screen.getByRole('button', { name: /on GitHub/u })).toBeInTheDocument()
    height.mockRestore()
  })
})
