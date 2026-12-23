import type { LinkedChangeRequestGlyph } from '@shared/types/linked-change-request'
import { act, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useGitStore } from '@/features/git'
import { useSessionStatusStore } from '@/features/sessions/state'
import type { SessionChangeRequestRow } from '@/queries/linked-change-request-view'
import { useSidebarChangeRequestStore } from '../../state/sidebar-change-request-store'
import { qaOne, renderRow, SESSION_ID, session } from './SessionListItem.two-line.test-utils'

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    getGitStatus: vi.fn(),
    listGitBranches: vi.fn(),
    onGitWorkingTreeChanged: () => () => {},
  },
}))

// The lazily loaded glyph chunk's read; the rows here take their summaries from the store.
vi.mock('@/queries/linked-change-requests', () => ({
  useSessionLinkedChangeRequests: () => ({ requests: [], loaded: true, error: null }),
  useLinkedChangeRequestSummaries: () => ({ rows: new Map(), truncated: false, loaded: false }),
}))

const MAIN: LinkedChangeRequestGlyph = {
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

const host = { openInApp: vi.fn(async () => undefined), showError: vi.fn() }

function linkRequest(overrides: Partial<SessionChangeRequestRow> = {}) {
  const row: SessionChangeRequestRow = {
    sessionId: SESSION_ID,
    main: MAIN,
    count: 1,
    workingWhileChecksRun: false,
    requests: [MAIN],
    ...overrides,
  }
  act(() => {
    useSidebarChangeRequestStore.getState().setRows(new Map([[SESSION_ID, row]]), host)
  })
}

const glyphButton = () => screen.findByRole('button', { name: /^Pull request #10482/u })

describe('a sidebar row with a linked change request', () => {
  beforeEach(() => {
    useGitStore.setState({ statusByWorkingPath: {} })
    useSessionStatusStore.setState({
      statuses: new Map(),
      completedAt: new Map(),
      lastVisitedAt: new Map(),
      phases: new Map(),
    })
  })
  afterEach(() => {
    act(() => {
      useSidebarChangeRequestStore.setState({ rows: new Map(), host: null })
    })
  })

  it('draws nothing for a Session with no linked request', () => {
    renderRow(session(), { detailed: true })
    expect(qaOne('sidebar-row-change-request')).toBeNull()
  })

  it('ends a one-line row in the glyph alone, after the time', async () => {
    linkRequest()
    renderRow(session(), { detailed: false })
    const glyph = await glyphButton()
    expect(glyph).toHaveTextContent('')
    const tail = qaOne('sidebar-row-one-line-tail')
    expect(tail?.lastElementChild?.contains(glyph)).toBe(true)
  })

  it('shows the number and state on a detailed row’s second line', async () => {
    linkRequest()
    renderRow(session(), { detailed: true })
    const glyph = await glyphButton()
    expect(glyph).toHaveTextContent('#10482 Open')
    expect(qaOne('sidebar-row-line2')?.contains(glyph)).toBe(true)
  })

  it('reads as working while its checks run, on an otherwise idle Session', async () => {
    linkRequest({ workingWhileChecksRun: true })
    renderRow(session(), { detailed: true })
    await glyphButton()
    expect(qaOne('sidebar-row-state')).toHaveTextContent('Checks running')
  })

  it('never covers a state that asks something of the person', async () => {
    useSessionStatusStore.setState({ statuses: new Map([[SESSION_ID, 'awaiting-input']]) })
    linkRequest({ workingWhileChecksRun: true })
    renderRow(session(), { detailed: true })
    await glyphButton()
    expect(qaOne('sidebar-row-state')).not.toHaveTextContent('Checks running')
  })
})
