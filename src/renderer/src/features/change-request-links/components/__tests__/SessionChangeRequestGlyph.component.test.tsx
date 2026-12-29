import { SessionId } from '@shared/types/brand'
import type { LinkedChangeRequestGlyph } from '@shared/types/linked-change-request'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  LinkedChangeRequestView,
  SessionChangeRequestRow,
} from '@/queries/linked-change-request-view'
import { registerSidebarSessionActions } from '@/features/sidebar/lib'
import type { SidebarSessionActions } from '@/features/sidebar/model'
import { useSidebarChangeRequestStore } from '@/features/sidebar/state'
import { SessionChangeRequestGlyph } from '../SessionChangeRequestGlyph'

const { openAtDestination, linked } = vi.hoisted(() => {
  const state: { requests: readonly unknown[]; error: string | null } = {
    requests: [],
    error: null,
  }
  return { openAtDestination: vi.fn(), linked: state }
})

vi.mock('@/queries/linked-change-requests', () => ({
  useSessionLinkedChangeRequests: () => ({ ...linked, loaded: true }),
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

vi.mock('@/features/session-summary/components', () => ({
  openChangeRequestAtDestination: openAtDestination,
}))

const SESSION = SessionId('session-1')

function glyph(overrides: Partial<LinkedChangeRequestGlyph> = {}) {
  const result: LinkedChangeRequestGlyph = {
    key: 'pr-10482',
    url: 'https://github.com/OpenWaggle/OpenWaggle/pull/10482',
    provider: 'github',
    number: 10482,
    title: 'Sidebar glyph and hover card',
    state: 'open',
    failedChecks: 0,
    reviewDecision: null,
    watch: null,
    ...overrides,
  }
  return result
}

function changeRequestRow(
  main: LinkedChangeRequestGlyph,
  others: readonly LinkedChangeRequestGlyph[] = [],
) {
  const row: SessionChangeRequestRow = {
    sessionId: SESSION,
    main,
    count: others.length + 1,
    workingWhileChecksRun: false,
    // Oldest first: the main request is not always the first linked.
    requests: [...others, main],
  }
  return row
}

function view(request: LinkedChangeRequestGlyph, overrides: Partial<LinkedChangeRequestView>) {
  const result: LinkedChangeRequestView = {
    sessionId: SESSION,
    key: request.key,
    url: request.url,
    provider: request.provider,
    host: 'github.com',
    repository: 'OpenWaggle/OpenWaggle',
    number: request.number,
    title: request.title,
    state: request.state,
    draft: false,
    checks: { state: 'none', passed: 0, failed: 0, pending: 0, waiting: 0, failedNames: [] },
    reviewDecision: request.reviewDecision,
    unresolvedCommentCount: 0,
    source: 'person',
    linkedAt: 1,
    readAt: 1,
    watched: false,
    watch: null,
    ...overrides,
  }
  return result
}

const host = { openInApp: vi.fn(async () => undefined), copyLink: vi.fn(), showError: vi.fn() }

function renderGlyph(row: SessionChangeRequestRow, detailed = false) {
  useSidebarChangeRequestStore.getState().setRows(new Map([[SESSION, row]]), host)
  return render(
    <SessionChangeRequestGlyph row={row} detailed={detailed} projectPath="/repo/openwaggle" />,
  )
}

function openCard() {
  fireEvent.click(screen.getByRole('button', { name: /^Pull request/u }))
  return screen.getByRole('group', { name: 'Linked to this session' })
}

describe('SessionChangeRequestGlyph', () => {
  beforeEach(() => {
    linked.requests = []
    linked.error = null
  })
  afterEach(() => {
    registerSidebarSessionActions(null)
    vi.clearAllMocks()
  })

  it('shows only the glyph on a one-line row, with its state in words', () => {
    renderGlyph(changeRequestRow(glyph()))
    const button = screen.getByRole('button', { name: 'Pull request #10482, open' })
    expect(button).toHaveAttribute('data-state', 'open')
    expect(button).toHaveTextContent('')
    expect(screen.queryByTestId('sidebar-row-change-request-mark')).toBeNull()
  })

  it('adds the number, state and other links on a detailed row', () => {
    renderGlyph(changeRequestRow(glyph(), [glyph({ key: 'pr-1', number: 1 })]), true)
    expect(
      screen.getByRole('button', { name: 'Pull request #10482, open, and 1 more linked' }),
    ).toHaveTextContent('#10482 Open +1')
  })

  it('marks a request whose checks failed', () => {
    renderGlyph(changeRequestRow(glyph({ failedChecks: 2 })))
    expect(
      screen.getByRole('button', { name: 'Pull request #10482, open, 2 checks failed' }),
    ).toBeInTheDocument()
    expect(document.querySelector('[data-qa="sidebar-row-change-request-mark"]')).not.toBeNull()
  })

  // SessionChangeRequestCardDetails.tsx said "2 checks running" of a run waiting for approval.
  it('says in the card which checks wait for approval, with no mark on the row', () => {
    const main = glyph()
    linked.requests = [
      view(main, {
        checks: { state: 'pending', passed: 3, failed: 0, pending: 2, waiting: 1, failedNames: [] },
      }),
    ]
    renderGlyph(changeRequestRow(main))

    expect(document.querySelector('[data-qa="sidebar-row-change-request-mark"]')).toBeNull()
    const card = openCard()
    expect(card.textContent).toContain('1 check waiting for approval, 1 running')
  })

  it('says nothing of the failed checks of a merged request, on the row or in the card', () => {
    const merged = glyph({ state: 'merged', failedChecks: 2 })
    linked.requests = [
      view(merged, {
        checks: {
          state: 'failing',
          passed: 3,
          failed: 2,
          pending: 0,
          waiting: 0,
          failedNames: ['lint'],
        },
      }),
    ]
    renderGlyph(changeRequestRow(merged))

    expect(document.querySelector('[data-qa="sidebar-row-change-request-mark"]')).toBeNull()
    const card = openCard()
    expect(card.textContent).not.toMatch(/failed|lint/u)
  })

  it('lists every linked request in the card, the main one first, with its details', () => {
    const main = glyph({ failedChecks: 1, reviewDecision: 'changes-requested' })
    const older = glyph({
      key: 'pr-10400',
      number: 10400,
      title: 'Older request',
      state: 'merged',
      watch: { until: 'checks', startedBy: 'agent-tool', startedAt: 1, checksRunning: true },
    })
    linked.requests = [
      view(main, {
        checks: {
          state: 'failing',
          passed: 4,
          failed: 1,
          pending: 0,
          waiting: 0,
          failedNames: ['lint'],
        },
        unresolvedCommentCount: 3,
      }),
    ]
    renderGlyph(changeRequestRow(main, [older]))
    openCard()

    const [firstItem, secondItem, extra] = document.querySelectorAll<HTMLElement>(
      '[data-qa="change-request-card-item"]',
    )
    if (!firstItem || !secondItem) throw new Error('Expected two card items')
    expect(extra).toBeUndefined()
    const first = within(firstItem)
    expect(first.getByRole('button', { name: 'Sidebar glyph and hover card' })).toBeVisible()
    expect(
      first.getByRole('button', { name: 'OpenWaggle/OpenWaggle #10482 on GitHub' }),
    ).toBeVisible()
    expect(first.getByText('Changes requested')).toBeVisible()
    expect(first.getByText('1 of 5 checks failed')).toBeVisible()
    expect(first.getByRole('button', { name: 'lint' })).toBeVisible()
    expect(first.getByText('3 unresolved comments')).toBeVisible()

    const second = within(secondItem)
    expect(second.getByText('Merged')).toBeVisible()
    expect(second.getByText('Watching until checks finish')).toBeVisible()
    // The main request is open: nothing offers to archive.
    expect(screen.queryByRole('button', { name: 'Archive session' })).toBeNull()
  })

  it('opens a title at the open destination, in the inspector for this Session', async () => {
    openAtDestination.mockImplementation(
      async (input: { url: string; openInInspector: (url: string) => void }) => {
        input.openInInspector(input.url)
      },
    )
    renderGlyph(changeRequestRow(glyph()))
    openCard()
    fireEvent.click(screen.getByRole('button', { name: 'Sidebar glyph and hover card' }))

    await waitFor(() => {
      expect(host.openInApp).toHaveBeenCalledWith(SESSION, glyph().url)
    })
    expect(openAtDestination).toHaveBeenCalledWith(
      expect.objectContaining({
        url: glyph().url,
        projectPath: '/repo/openwaggle',
        ownerKey: String(SESSION),
      }),
    )
    // The card closes on the way out.
    expect(screen.queryByRole('group', { name: 'Linked to this session' })).toBeNull()
  })

  it('opens the number on the provider site, never in the inspector', async () => {
    renderGlyph(changeRequestRow(glyph()))
    openCard()
    // The Session's full links have not arrived: the reference is the number alone.
    fireEvent.click(screen.getByRole('button', { name: '#10482 on GitHub' }))
    await waitFor(() => {
      expect(openAtDestination).toHaveBeenCalledWith(
        expect.objectContaining({ url: glyph().url, openInInspector: null }),
      )
    })
    expect(host.openInApp).not.toHaveBeenCalled()
  })

  it('tells the person when a request could not be opened', async () => {
    openAtDestination.mockRejectedValueOnce(new Error('No browser'))
    renderGlyph(changeRequestRow(glyph()))
    openCard()
    fireEvent.click(screen.getByRole('button', { name: 'Sidebar glyph and hover card' }))
    await waitFor(() => {
      expect(host.showError).toHaveBeenCalledOnce()
    })
  })

  it('offers to archive a Session whose main request merged, and archives only on the press', () => {
    const archive = vi.fn()
    const actions: SidebarSessionActions = {
      select: vi.fn(),
      delete: vi.fn(),
      archive,
      markUnread: vi.fn(),
      clone: vi.fn(),
      togglePin: vi.fn(),
      popOut: vi.fn(),
    }
    registerSidebarSessionActions(actions)
    renderGlyph(changeRequestRow(glyph({ state: 'merged' })))
    expect(screen.getByRole('button', { name: 'Pull request #10482, merged' })).toHaveAttribute(
      'data-state',
      'merged',
    )
    openCard()
    expect(screen.getByText("This session's pull request merged.")).toBeVisible()
    expect(archive).not.toHaveBeenCalled()

    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Archive session' }))
    })
    expect(archive).toHaveBeenCalledWith(SESSION)
  })
})
