import { SessionId } from '@shared/types/brand'
import type { LinkedChangeRequestGlyph } from '@shared/types/linked-change-request'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useInspectorFocusStore } from '@/features/change-request-inspector/model'
import type {
  LinkedChangeRequestView,
  SessionChangeRequestRow,
} from '@/queries/linked-change-request-view'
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
    checks: { state: 'none', passed: 0, failed: 0, pending: 0, failedNames: [] },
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

/*
 * The card's links into the inspector (issue 702, story 12). Before, a failed check's name and
 * the comment count were text (`ChangeRequestCardDetails`).
 */
const MAIN = glyph({ failedChecks: 2 })
const OTHER = glyph({
  key: 'pr-10400',
  url: 'https://github.com/OpenWaggle/OpenWaggle/pull/10400',
  number: 10400,
  title: 'Older request',
})

function renderLoadedCard() {
  linked.requests = [
    view(MAIN, {
      checks: {
        state: 'failing',
        passed: 3,
        failed: 2,
        pending: 0,
        failedNames: ['lint', 'unit'],
      },
      unresolvedCommentCount: 3,
    }),
  ]
  renderGlyph(changeRequestRow(MAIN, [OTHER]))
  return openCard()
}

const cardClosed = () => screen.queryByRole('group', { name: 'Linked to this session' }) === null

describe('the card opens the inspector at a place', () => {
  beforeEach(() => {
    linked.requests = []
    linked.error = null
    useInspectorFocusStore.setState({ request: null })
  })
  afterEach(() => {
    vi.clearAllMocks()
  })

  it("opens a failed check's log in the inspector and closes the card", () => {
    renderLoadedCard()
    fireEvent.click(screen.getByRole('button', { name: 'unit' }))

    expect(useInspectorFocusStore.getState().request).toEqual({
      sessionId: String(SESSION),
      url: MAIN.url,
      target: { kind: 'check-log', checkName: 'unit' },
    })
    expect(host.openInApp).toHaveBeenCalledWith(SESSION, MAIN.url)
    expect(cardClosed()).toBe(true)
  })

  it('opens the first unresolved thread from the comment count', () => {
    renderLoadedCard()
    fireEvent.click(screen.getByRole('button', { name: '3 unresolved comments' }))

    expect(useInspectorFocusStore.getState().request).toEqual({
      sessionId: String(SESSION),
      url: MAIN.url,
      target: { kind: 'unresolved-thread' },
    })
    expect(host.openInApp).toHaveBeenCalledWith(SESSION, MAIN.url)
    expect(cardClosed()).toBe(true)
  })
})
