import { QueryClientProvider } from '@tanstack/react-query'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createRendererQueryClient } from '@/queries/query-client'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { ChangeRequestDetail } from '../ChangeRequestDetail'
import { answerSection, REQUEST_URL } from './detail-fixtures'

const mocks = vi.hoisted(() => ({
  readChangeRequest: vi.fn(),
  copyToClipboard: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    readChangeRequest: mocks.readChangeRequest,
    copyToClipboard: mocks.copyToClipboard,
  }),
}))

// The real DiffBlock pulls in Pierre and the syntax runtime; the stub shows the patch it gets.
vi.mock('@/shared/ui/DiffBlock', () => ({
  DiffBlock: ({ patch }: { readonly patch: string }) => (
    <pre data-testid="thread-code">{patch}</pre>
  ),
}))

beforeEach(() => {
  vi.clearAllMocks()
  mocks.readChangeRequest.mockImplementation(answerSection)
})

async function renderOnTab(tab: string) {
  await renderInMemoryRouter(
    <QueryClientProvider client={createRendererQueryClient()}>
      <ChangeRequestDetail
        url={REQUEST_URL}
        onClose={vi.fn()}
        listHidden={false}
        onToggleList={vi.fn()}
      />
    </QueryClientProvider>,
    `/pages/pull-requests?tab=${tab}`,
  )
  return screen.findByRole('tabpanel')
}

describe('ChangeRequestDetail tabs', () => {
  it('starts the conversation with the description and puts the timeline and thread code in it', async () => {
    const user = userEvent.setup()
    const panel = await renderOnTab('conversation')

    expect(await within(panel).findByText(/wrote the description/u)).toBeVisible()
    expect(within(panel).getByText(/runs under the one-minute limit/u)).toBeVisible()
    expect(within(panel).getByText(/pushed 1 commit/u)).toBeVisible()
    // An open thread shows the lines it was written on, up to the commented one.
    const code = await within(panel).findByTestId('thread-code')
    expect(code).toHaveTextContent('+ if (result.timedOut) return timedOut(args)')
    expect(code).toHaveTextContent('@@ -39,2 +39,3 @@')
    await user.click(within(panel).getByRole('button', { name: /src\/cli-runner\.ts:41/u }))
    expect(within(panel).queryByTestId('thread-code')).toBeNull()
  })

  it('opens a check log beside the list, copies it, and closes on Escape back to its button', async () => {
    const user = userEvent.setup()
    const panel = await renderOnTab('checks')
    const toggle = await within(panel).findByRole('button', { name: 'Log of Typecheck & Lint' })

    await user.click(toggle)

    const log = await within(panel).findByRole('region', { name: 'Log' })
    expect(log).toHaveTextContent('Process completed with exit code 1.')
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    expect(within(panel).getByText(/The last lines of the log/u)).toBeVisible()
    await user.click(
      within(panel).getByRole('button', { name: 'Copy the log of Typecheck & Lint' }),
    )
    expect(mocks.copyToClipboard).toHaveBeenCalledWith(expect.stringContaining('error TS2345'))

    log.focus()
    await user.keyboard('{Escape}')

    expect(within(panel).queryByRole('region', { name: 'Log' })).toBeNull()
    expect(toggle).toHaveFocus()
  })

  it('lists commits oldest first with their checks and reads the next page on request', async () => {
    const user = userEvent.setup()
    const panel = await renderOnTab('commits')

    const rows = await within(panel).findAllByRole('listitem')
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining('bound glab api calls'),
      expect.stringContaining('server that never answers'),
    ])
    expect(within(rows[1] ?? panel).getByRole('img', { name: 'Checks failed' })).toBeVisible()
    expect(within(rows[0] ?? panel).getByText('a41c9e2')).toBeVisible()
    await user.click(within(panel).getByRole('button', { name: 'Load more commits' }))

    expect(await within(panel).findByText('docs(memory): note the glab limit')).toBeVisible()
    await waitFor(() =>
      expect(within(panel).queryByRole('button', { name: 'Load more commits' })).toBeNull(),
    )
  })
})
