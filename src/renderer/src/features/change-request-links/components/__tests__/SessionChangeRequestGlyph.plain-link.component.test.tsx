import { SessionId } from '@shared/types/brand'
import type { LinkedChangeRequestGlyph } from '@shared/types/linked-change-request'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionChangeRequestRow } from '@/queries/linked-change-request-view'
import { useSidebarChangeRequestStore } from '@/features/sidebar/state'
import { SessionChangeRequestGlyph } from '../SessionChangeRequestGlyph'

const { openAtDestination } = vi.hoisted(() => ({ openAtDestination: vi.fn() }))

vi.mock('@/queries/linked-change-requests', () => ({
  useSessionLinkedChangeRequests: () => ({ requests: [], loaded: true, error: null }),
  useLinkedChangeRequestSummaries: () => ({ rows: new Map(), truncated: false, loaded: false }),
}))

vi.mock('@/queries/linked-issues', () => ({
  useSessionLinkedIssues: () => ({ issues: [], loaded: true, error: null }),
  useLinkedIssueSummaries: () => ({
    rows: new Map(),
    truncated: false,
    loaded: false,
    failed: false,
  }),
}))

// A request keyed `throws` fails to render, as a glyph with a bug would.
vi.mock('../../lib/change-request-glyph', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/change-request-glyph')>()
  return {
    ...actual,
    changeRequestPresentation: (request: LinkedChangeRequestGlyph) => {
      if (request.key === 'throws') throw new Error('No presentation')
      return actual.changeRequestPresentation(request)
    },
  }
})

vi.mock('@/features/session-summary/components', () => ({
  openChangeRequestAtDestination: openAtDestination,
}))

const SESSION = SessionId('session-1')

/** A request on a host OpenWaggle has no driver for: linked, never read. */
const PLAIN_LINK: LinkedChangeRequestGlyph = {
  key: 'link:git.example.org/acme/app/pull/7',
  url: 'https://git.example.org/acme/app/pull/7',
  provider: null,
  number: null,
  title: null,
  state: null,
  failedChecks: null,
  reviewDecision: null,
  watch: null,
}

const OPEN_REQUEST: LinkedChangeRequestGlyph = {
  key: 'pr-10482',
  url: 'https://github.com/OpenWaggle/OpenWaggle/pull/10482',
  provider: 'github',
  number: 10482,
  title: 'Sidebar glyph',
  state: 'open',
  failedChecks: 0,
  reviewDecision: null,
  watch: null,
}

const host = { openInApp: vi.fn(async () => undefined), copyLink: vi.fn(), showError: vi.fn() }

function renderGlyph(main: LinkedChangeRequestGlyph, detailed: boolean) {
  const row: SessionChangeRequestRow = {
    sessionId: SESSION,
    main,
    count: 1,
    workingWhileChecksRun: false,
    requests: [main],
  }
  useSidebarChangeRequestStore.getState().setRows(new Map([[SESSION, row]]), host)
  render(<SessionChangeRequestGlyph row={row} detailed={detailed} projectPath="/repo" />)
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('a plain link on a sidebar row', () => {
  it('draws the link glyph with no state, named for where it goes', () => {
    renderGlyph(PLAIN_LINK, true)

    const button = screen.getByRole('button', { name: 'Link to git.example.org' })
    expect(button).toHaveAttribute('data-state', 'link')
    // No "Not read yet": nothing will ever read it.
    expect(button.textContent).toBe('')
    expect(button.querySelector('.lucide-link-2')?.parentElement).toHaveClass('text-text-tertiary')
  })

  it('shows its address in the card, and where it opens', async () => {
    renderGlyph(PLAIN_LINK, false)
    fireEvent.click(screen.getByRole('button', { name: 'Link to git.example.org' }))

    const card = screen.getByRole('group', { name: 'Linked to this session' })
    const item = within(card).getByRole('listitem')
    expect(within(item).getByRole('button', { name: 'git.example.org/acme/app/pull/7' })).toBe(
      within(item).getAllByRole('button')[0],
    )
    // The address and where it opens, and no state word.
    expect(item.textContent).toBe('git.example.org/acme/app/pull/7Opens on git.example.org')

    // Its title opens the address itself: there is no inspector for a host nothing reads.
    fireEvent.click(within(item).getByRole('button', { name: 'git.example.org/acme/app/pull/7' }))
    await waitFor(() =>
      expect(openAtDestination).toHaveBeenCalledWith(
        expect.objectContaining({ url: PLAIN_LINK.url, openInInspector: null }),
      ),
    )
  })
})

describe('the glyph button', () => {
  it('says what a press does, beside the state its name says', () => {
    renderGlyph(OPEN_REQUEST, false)

    const button = screen.getByRole('button', { name: 'Pull request #10482, open' })
    expect(button).toHaveAccessibleDescription('Shows the pull requests linked to this session')
  })

  it('takes a 20px press on a detailed row, as the row’s other controls do', () => {
    renderGlyph(OPEN_REQUEST, true)

    const button = screen.getByRole('button', { name: 'Pull request #10482, open' })
    // jsdom lays nothing out: the classes are the size. The margins keep the 16px line.
    expect(button).toHaveClass('h-5', '-my-0.5')
  })
})

describe('a glyph that fails to render', () => {
  it('draws nothing, says so in the log, and leaves the row standing', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    // React reports the caught error as well; this test reads only the glyph's own line.
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const broken: LinkedChangeRequestGlyph = { ...OPEN_REQUEST, key: 'throws' }

    render(
      <div data-testid="row">
        <span>Session title</span>
        <SessionChangeRequestGlyph
          row={{
            sessionId: SESSION,
            main: broken,
            count: 1,
            workingWhileChecksRun: false,
            requests: [broken],
          }}
          detailed={false}
          projectPath="/repo"
        />
      </div>,
    )

    expect(screen.getByTestId('row')).toHaveTextContent('Session title')
    expect(screen.queryByRole('button')).toBeNull()
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('A change request glyph failed to render'),
    )
    vi.restoreAllMocks()
  })
})
