import type { ChangeRequestWriteResult } from '@shared/types/change-request-write'
import { QueryClientProvider } from '@tanstack/react-query'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createRendererQueryClient } from '@/queries/query-client'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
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
  mocks.writeChangeRequest.mockResolvedValue(DONE)
})

async function openEditForm(page: ChangeRequestPageDetail = EDITABLE_PAGE_DETAIL) {
  mocks.readChangeRequest.mockImplementation(answerSectionWith(page))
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
  const edit = await screen.findByRole('button', { name: 'Edit title' })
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
    // The description is edited on its card in the conversation, not here.
    expect(within(form).getAllByRole('textbox')).toHaveLength(2)
    await user.clear(title)
    await user.type(title, 'Host: bound every glab call')
    await user.keyboard('{Meta>}{Enter}{/Meta}')

    expect(mocks.writeChangeRequest).toHaveBeenCalledExactlyOnceWith(
      { url: REQUEST_URL },
      { action: 'update', title: 'Host: bound every glab call' },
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
    expect(screen.getByRole('button', { name: 'Edit title' })).toHaveFocus()
    expect(mocks.writeChangeRequest).not.toHaveBeenCalled()
  })

  it("keeps the header's facts and, where the base cannot change, Save on the title's row", async () => {
    const merged = { ...EDITABLE_PAGE_DETAIL.detail, state: 'merged' as const }
    const { form, title } = await openEditForm({ ...EDITABLE_PAGE_DETAIL, detail: merged })

    expect(within(form).queryByRole('textbox', { name: 'Base branch' })).toBeNull()
    const save = within(form).getByRole('button', { name: /^Save/u })
    expect(title.parentElement).toContainElement(save)
    // Cancel and Save are one group that wraps under the field together, never apart.
    const buttons = within(form).getByRole('button', { name: 'Cancel' }).parentElement
    expect(buttons).toBe(save.parentElement)
    expect(buttons).not.toBe(title.parentElement)
    expect(buttons).toHaveClass('shrink-0')
    // The state, the actions and the rest of the header stay where they were.
    expect(screen.getByText('Merged')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /on GitHub/u })).toBeInTheDocument()
  })

  // Checked against `if (!saving) onClose(false)` in DetailEditForm.tsx `cancel`.
  it('waits for a running write on Cancel and Escape, then closes with its answer', async () => {
    let answer: (result: ChangeRequestWriteResult) => void = () => undefined
    mocks.writeChangeRequest.mockImplementation(
      () => new Promise<ChangeRequestWriteResult>((resolve) => (answer = resolve)),
    )
    const { user, form, title } = await openEditForm()
    await user.type(title, ' again')
    await user.keyboard('{Meta>}{Enter}{/Meta}')

    await user.click(within(form).getByRole('button', { name: 'Cancel' }))
    await user.keyboard('{Escape}')
    expect(screen.getByRole('form', { name: `Edit pull request ${NUMBER}` })).toBe(form)

    answer(DONE)
    await waitFor(() => expect(screen.queryByRole('form')).toBeNull())
  })

  // Checked against `page.capabilities.editBase &&` in DetailEditForm.tsx: a host that cannot move
  // a request to another base (TanStack Source) still offered the field, and refused it on Save.
  it('offers no base branch where the host cannot move the request, with Save on the title’s row', async () => {
    const titleOnly = { ...EDITABLE_PAGE_DETAIL.capabilities, editBase: false }
    const { form, title } = await openEditForm({ ...EDITABLE_PAGE_DETAIL, capabilities: titleOnly })

    expect(within(form).queryByRole('textbox', { name: 'Base branch' })).toBeNull()
    expect(title.parentElement).toContainElement(
      within(form).getByRole('button', { name: /^Save/u }),
    )
  })
})
