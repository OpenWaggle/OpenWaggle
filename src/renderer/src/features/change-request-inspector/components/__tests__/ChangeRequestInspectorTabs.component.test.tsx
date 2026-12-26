import { SessionId, WorkingPath } from '@shared/types/brand'
import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createRendererQueryClient } from '@/queries/query-client'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { ChangeRequestPanel } from '../ChangeRequestPanel'
import {
  answerReads,
  inspectorApi,
  panelSnapshot,
  REQUEST_URL,
  requestDetails,
  resetInspectorApi,
  sectionsRead,
} from './inspector-fixtures'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('./inspector-fixtures')).inspectorApi,
}))

const OTHER_URL = 'https://github.com/o/r/pull/8'

function inspector(requestUrl = REQUEST_URL) {
  return (
    <ChangeRequestPanel
      sessionId="session-a"
      workingPath={WorkingPath('/repo/session-a')}
      requestUrl={requestUrl}
      open
      onClose={vi.fn()}
      onSelectRequest={vi.fn()}
      onOpenDiff={vi.fn()}
      markdown={String}
    />
  )
}

function check(name: string, status: 'failed' | 'pending' | 'passed', required: boolean) {
  return { id: name, name, status, url: null, required }
}

describe('the inspector tabs', () => {
  beforeEach(() => {
    resetInspectorApi()
    inspectorApi.getChangeRequestPanel.mockImplementation(
      (_session: unknown, _path: unknown, url: string) =>
        Promise.resolve(
          panelSnapshot(
            requestDetails({
              url,
              title: url === OTHER_URL ? 'Other request' : 'Ship lifecycle panel',
              checks: [{ name: 'Unit', status: 'failed', url: null }],
              reviewDecision: 'review-required',
              merge: { allowed: false, reason: 'Needs review.', methods: ['merge'] },
            }),
          ),
        ),
    )
    answerReads({
      checks: {
        ok: true,
        value: {
          headCommit: 'abcdef1234567890',
          state: 'failing',
          checks: [
            check('Unit', 'failed', true),
            check('Lint', 'failed', false),
            check('Build', 'pending', true),
          ],
        },
      },
    })
  })

  it('names each blocker on the Overview and reads only what it shows, with the description', async () => {
    renderWithQueryClient(inspector())

    expect(await screen.findByText('The required check “Unit” failed.')).toBeInTheDocument()
    expect(screen.getByText('The required check “Build” is still running.')).toBeInTheDocument()
    expect(screen.getByText('It needs an approving review.')).toBeInTheDocument()
    expect(screen.getByText('The check “Lint” failed, but it is not required.')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Checks, 2 failed' })).toBeInTheDocument()
    // The detail says which tabs the host fills; the Overview reads the checks.
    expect(new Set(sectionsRead())).toEqual(new Set(['checks', 'detail']))
    expect(sectionsRead()).toHaveLength(2)
  })

  // Checked against `GLYPH` in MergeVerdictGlyph.tsx and `kindOf` in change-request-merge-blockers.ts.
  it('draws what still waits as a running check, and what needs fixing in red, each named', async () => {
    renderWithQueryClient(inspector())
    /** The glyph beside a blocker's sentence. */
    const glyphOf = async (sentence: string) =>
      within((await screen.findByText(sentence)).closest('li') ?? document.body).getByRole('img')

    const running = await glyphOf('The required check “Build” is still running.')
    expect(running).toHaveAccessibleName('Waiting')
    expect(running).toHaveClass('lucide-circle-dashed', 'text-warning')
    const review = await glyphOf('It needs an approving review.')
    expect(review).toHaveAccessibleName('Blocks the merge')
    expect(review).toHaveClass('text-error')
    expect(await glyphOf('The required check “Unit” failed.')).toHaveAccessibleName(
      'Blocks the merge',
    )
    expect(await glyphOf('The check “Lint” failed, but it is not required.')).toHaveAccessibleName(
      'Note',
    )
  })

  it('moves between tabs with the arrow, Home and End keys and reads each tab once shown', async () => {
    const user = userEvent.setup()
    renderWithQueryClient(inspector())
    const overview = await screen.findByRole('tab', { name: 'Overview' })
    overview.focus()

    await user.keyboard('{ArrowRight}')
    const checks = screen.getByRole('tab', { name: 'Checks, 2 failed' })
    expect(checks).toHaveFocus()
    expect(checks).toHaveAttribute('aria-selected', 'true')
    expect(
      within(screen.getByRole('tabpanel')).getByRole('heading', { name: 'Failed · 2' }),
    ).toBeVisible()
    expect(sectionsRead()).not.toContain('conversation')

    await user.keyboard('{End}')
    expect(screen.getByRole('tab', { name: 'Conversation' })).toHaveFocus()
    await waitFor(() => expect(sectionsRead()).toContain('conversation'))
    expect(await screen.findByText('No comments or reviews yet.')).toBeVisible()

    await user.keyboard('{Home}')
    expect(overview).toHaveFocus()
    expect(overview).toHaveAttribute('aria-selected', 'true')
    await user.keyboard('{ArrowLeft}')
    expect(screen.getByRole('tab', { name: 'Conversation' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(overview).toHaveAttribute('tabindex', '-1')
  })

  it('keeps the chosen tab for each request while the panel is open', async () => {
    const user = userEvent.setup()
    const client = createRendererQueryClient()
    const shown = (url = REQUEST_URL) => (
      <QueryClientProvider client={client}>{inspector(url)}</QueryClientProvider>
    )
    const view = render(shown())
    await user.click(await screen.findByRole('tab', { name: 'Checks, 2 failed' }))

    view.rerender(shown(OTHER_URL))
    await screen.findByRole('heading', { name: 'Other request' })
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true')

    view.rerender(shown())
    await screen.findByRole('heading', { name: 'Ship lifecycle panel' })
    expect(screen.getByRole('tab', { name: 'Checks, 2 failed' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
  })

  it('shows a request on a host with no driver as its plain link', async () => {
    const url = 'https://git.example.com/o/r/pull/3'
    inspectorApi.listLinkedChangeRequests.mockResolvedValue([
      {
        sessionId: SessionId('session-a'),
        key: url,
        identity: { provider: null, host: null, owner: null, repository: null, number: null, url },
        source: 'person',
        linkedAt: 1,
        snapshot: null,
        watch: null,
      },
    ])
    renderWithQueryClient(inspector(url))

    expect(
      await screen.findByText(
        'OpenWaggle cannot read requests on this host, so the Session keeps this one as a link.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open on git.example.com' })).toBeInTheDocument()
    expect(screen.queryByRole('tablist')).toBeNull()
  })
})
