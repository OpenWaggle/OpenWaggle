import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import type { ChangeRequestWriteResult } from '@shared/types/change-request-write'
import { QueryClientProvider } from '@tanstack/react-query'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createRendererQueryClient } from '@/queries/query-client'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { ChangeRequestDetail } from '../ChangeRequestDetail'
import {
  ALL_PERMISSIONS,
  answerSectionWith,
  EDITABLE_PAGE_DETAIL,
  REQUEST_URL,
} from './detail-fixtures'

const BODY = EDITABLE_PAGE_DETAIL.detail.body ?? ''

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

// The thread code's DiffBlock pulls in Pierre and its worker; the card does not need it.
vi.mock('@/shared/ui/DiffBlock', () => ({ DiffBlock: () => null }))

beforeEach(() => {
  vi.clearAllMocks()
  mocks.writeChangeRequest.mockResolvedValue({ status: 'done', detail: null })
})

async function renderConversation(page: ChangeRequestPageDetail = EDITABLE_PAGE_DETAIL) {
  mocks.readChangeRequest.mockImplementation(answerSectionWith(page))
  await renderInMemoryRouter(
    <QueryClientProvider client={createRendererQueryClient()}>
      <ChangeRequestDetail
        url={REQUEST_URL}
        onClose={vi.fn()}
        listHidden={false}
        onToggleList={vi.fn()}
      />
    </QueryClientProvider>,
    '/pages/pull-requests?tab=conversation',
  )
  const panel = await screen.findByRole('tabpanel')
  const card = (await within(panel).findByText(/wrote the description/u)).closest('article')
  if (card === null) throw new Error('The description card did not show.')
  return card
}

async function openEditor() {
  const user = userEvent.setup()
  const card = await renderConversation()
  await user.click(within(card).getByRole('button', { name: 'Edit description' }))
  const form = within(card).getByRole('form', { name: 'Edit the description' })
  return { user, card, form, field: within(form).getByRole('textbox', { name: 'Description' }) }
}

describe('DescriptionEditor', () => {
  const base = EDITABLE_PAGE_DETAIL
  it.each([
    {
      why: 'the host cannot',
      page: { ...base, capabilities: { ...base.capabilities, edit: false } },
    },
    {
      why: 'the person may not',
      page: { ...base, permissions: { ...ALL_PERMISSIONS, edit: false } },
    },
  ])('offers no Edit on the card where $why edit the request', async ({ page }) => {
    const card = await renderConversation(page)

    expect(within(card).getByText(/one-minute limit/u)).toBeInTheDocument()
    expect(within(card).queryByRole('button', { name: 'Edit description' })).toBeNull()
  })

  it('offers Edit on an empty description, which reads "No description"', async () => {
    const card = await renderConversation({ ...base, detail: { ...base.detail, body: null } })

    expect(within(card).getByText('No description.')).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: 'Edit description' })).toBeInTheDocument()
  })

  it('opens on the card, focused at the top, at least six rows, with a scrollbar and a handle', async () => {
    const { card, field } = await openEditor()

    expect(field).toHaveFocus()
    expect(field).toHaveProperty('selectionStart', 0)
    expect(field).toHaveValue(BODY)
    expect(field).toHaveAttribute('rows', '6')
    expect(field).toHaveClass('resize-y')
    expect(field.className).not.toContain('scrollbar-width:none')
    // The text it replaces is gone from the card; the header keeps the title's Edit.
    expect(within(card).queryByText(/one-minute limit/u, { selector: 'p' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Edit title' })).toBeInTheDocument()
  })

  it('writes the description alone, then the card shows the new text', async () => {
    const saved = { ...base.detail, body: `${BODY} Tested on GitLab.` }
    mocks.writeChangeRequest.mockImplementation(() => {
      // The host now holds the new text: the reads after the write answer with it.
      mocks.readChangeRequest.mockImplementation(answerSectionWith({ ...base, detail: saved }))
      const done: ChangeRequestWriteResult = { status: 'done', detail: saved }
      return Promise.resolve(done)
    })
    const { user, card, field } = await openEditor()

    await user.type(field, ' Tested on GitLab.')
    await user.keyboard('{Meta>}{Enter}{/Meta}')

    expect(mocks.writeChangeRequest).toHaveBeenCalledExactlyOnceWith(
      { url: REQUEST_URL },
      { action: 'update', body: saved.body },
    )
    await waitFor(() => expect(within(card).queryByRole('form')).toBeNull())
    expect(within(card).getByText(/Tested on GitLab\./u)).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: 'Edit description' })).toHaveFocus()
  })

  it('keeps the typed text and says why after a refused write', async () => {
    mocks.writeChangeRequest.mockResolvedValue({
      status: 'refused',
      code: 'forbidden',
      message: 'GitHub refused: you cannot edit this pull request.',
    } satisfies ChangeRequestWriteResult)
    const { user, form, field } = await openEditor()

    await user.type(field, ' More.')
    await user.click(within(form).getByRole('button', { name: /^Save/u }))

    expect(await within(form).findByRole('alert')).toHaveTextContent(/you cannot edit/u)
    expect(field).toHaveValue(`${BODY} More.`)
  })

  it.each([
    {
      how: 'Cancel',
      close: (user: ReturnType<typeof userEvent.setup>, form: HTMLElement) =>
        user.click(within(form).getByRole('button', { name: 'Cancel' })),
    },
    {
      how: 'Escape',
      close: (user: ReturnType<typeof userEvent.setup>) => user.keyboard('{Escape}'),
    },
  ])('closes on $how without writing and shows the text it had', async ({ close }) => {
    const { user, card, form, field } = await openEditor()

    await user.type(field, ' Not this.')
    await close(user, form)

    expect(within(card).queryByRole('form')).toBeNull()
    expect(within(card).getByText(/one-minute limit\.$/u)).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: 'Edit description' })).toHaveFocus()
    expect(mocks.writeChangeRequest).not.toHaveBeenCalled()
  })

  // Checked against `if (!saving) onClose()` in DescriptionEditor.tsx `cancel`.
  it('waits for a running write on Cancel and Escape, then closes with its answer', async () => {
    let answer: (result: ChangeRequestWriteResult) => void = () => undefined
    mocks.writeChangeRequest.mockImplementation(
      () => new Promise<ChangeRequestWriteResult>((resolve) => (answer = resolve)),
    )
    const { user, card, form, field } = await openEditor()
    await user.type(field, ' More.')
    await user.keyboard('{Meta>}{Enter}{/Meta}')

    const cancel = within(form).getByRole('button', { name: 'Cancel' })
    expect(cancel).toHaveAttribute('aria-disabled', 'true')
    await user.click(cancel)
    await user.keyboard('{Escape}')
    expect(within(card).getByRole('form', { name: 'Edit the description' })).toBe(form)

    answer({ status: 'done', detail: null })
    await waitFor(() => expect(within(card).queryByRole('form')).toBeNull())
  })
})
