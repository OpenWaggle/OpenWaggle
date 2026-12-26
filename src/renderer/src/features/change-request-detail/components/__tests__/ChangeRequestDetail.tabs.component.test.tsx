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

  // Checked against the `scrollIntoView` effect in DetailTabs.tsx.
  it('scrolls the chosen tab into the strip, from the link and from a click', async () => {
    const user = userEvent.setup()
    const scrolled = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
    await renderOnTab('commits')

    const strip = screen.getByRole('tablist', { name: 'Request details' })
    const commits = within(strip).getByRole('tab', { name: /^Commits/u })
    expect(scrolled.mock.contexts).toContain(commits)
    const checks = within(strip).getByRole('tab', { name: /^Checks/u })
    await user.click(checks)
    expect(scrolled.mock.contexts.at(-1)).toBe(checks)
    expect(scrolled).toHaveBeenLastCalledWith({ block: 'nearest', inline: 'nearest' })
  })

  // Checked against `countsText` in the deps of the `scrollIntoView` effect, and `scroll-px-2`,
  // in DetailTabs.tsx: a count that arrives late widens the tabs past the strip's inset.
  it('scrolls the chosen tab into the strip again once its count arrives, inset kept', async () => {
    const scrolled = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
    await renderOnTab('commits')
    const strip = screen.getByRole('tablist', { name: 'Request details' })
    const commits = within(strip).getByRole('tab', { name: /^Commits/u })
    const before = scrolled.mock.contexts.filter((element) => element === commits).length

    await within(strip).findByRole('tab', { name: /^Commits, /u })

    expect(scrolled.mock.contexts.filter((element) => element === commits).length).toBeGreaterThan(
      before,
    )
    expect(strip.parentElement).toHaveClass('scroll-px-2')
  })

  // Checked against the scroller's `overflow-y-hidden` and `edge-fade-x` in DetailTabs.tsx: the
  // chosen tab's underline overlaps the line under the strip, which made it scroll by 1px.
  it('scrolls the strip only sideways, fading the edge it can scroll toward', async () => {
    await renderOnTab('commits')
    const scroller = screen.getByRole('tablist', { name: 'Request details' }).parentElement

    expect(scroller).toHaveClass('overflow-x-auto', 'overflow-y-hidden', 'edge-fade-x')
  })

  // Checked against the `@max-md/tabs:` insets in DetailTabs.tsx. jsdom draws no container
  // queries, so the classes stand in: at 1024 the strip is 388px, and four tabs with
  // three-figure counts measured 404px, leaving Conversation under the fade.
  it('draws the tabs closer in a narrow strip, keeping the scroll inset the strip’s', async () => {
    await renderOnTab('commits')
    const strip = screen.getByRole('tablist', { name: 'Request details' })

    expect(strip).toHaveClass('@max-md/tabs:px-1.5')
    expect(strip.parentElement).toHaveClass('@max-md/tabs:scroll-px-1.5')
    expect(within(strip).getByRole('tab', { name: /^Commits/u })).toHaveClass('@max-md/tabs:px-1')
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
