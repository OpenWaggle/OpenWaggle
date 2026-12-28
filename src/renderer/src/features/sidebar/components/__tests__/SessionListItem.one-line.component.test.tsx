import { act, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useGitStore } from '@/features/git'
import { useSessionPopOutStore } from '@/features/session-pop-out/state'
import { useSessionStatusStore } from '@/features/sessions/state'
import { useTerminalActivityStore } from '@/features/terminal'
import {
  actions,
  qaOne,
  renderRow,
  SESSION_ID,
  session,
  TITLE,
  WORKTREE,
} from './SessionListItem.two-line.test-utils'

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    getGitStatus: vi.fn(),
    listGitBranches: vi.fn(),
    onGitWorkingTreeChanged: () => () => {},
  },
}))

const ONE_LINE = { detailed: false }
const QUEEN = {
  lineage: {
    role: 'queen' as const,
    directWorkerCount: 3,
    activeDirectWorkerCount: 0,
    agentDefinitionName: 'coordinator',
  },
}

function setWorkingAndRefactoring() {
  useSessionStatusStore.setState({
    statuses: new Map([[SESSION_ID, 'working']]),
    completedAt: new Map(),
    lastVisitedAt: new Map(),
    phases: new Map([[SESSION_ID, 'Refactoring']]),
  })
}

const titleButton = () => screen.getByRole('button', { name: TITLE })

describe('one-line session row (ADR 0093, decision 13)', () => {
  beforeEach(() => {
    useGitStore.setState({ statusByWorkingPath: {} })
    useSessionStatusStore.setState({
      statuses: new Map(),
      completedAt: new Map(),
      lastVisitedAt: new Map(),
      phases: new Map(),
    })
    useTerminalActivityStore.getState().reset()
  })

  afterEach(() => {
    useSessionPopOutStore.setState({ poppedOutSessionId: null, known: false })
  })

  it('draws the title and the time on one line, with no second line', () => {
    renderRow(session(), ONE_LINE)

    expect(qaOne('sidebar-row-line2')).toBeNull()
    const line = qaOne('sidebar-row-title-line')
    expect(line?.querySelector('[data-qa="sidebar-row-title"]')?.textContent).toBe(TITLE)
    expect(line?.querySelector('[data-qa="sidebar-row-when"]')?.textContent).toBe('4h')
    // Without the second line the row drops the two-line row's 44px minimum.
    expect(qaOne('sidebar-session-row')).not.toHaveClass('min-h-11')
  })

  it('moves the state, phase and provenance into the title control’s description', () => {
    setWorkingAndRefactoring()
    renderRow(session({ workspaceKind: 'worktree', worktreePath: WORKTREE }), ONE_LINE)

    expect(qaOne('sidebar-row-state')).toBeNull()
    // The phase is not drawn; only the hidden description holds it.
    expect(screen.queryByText('Refactoring')).toBeNull()
    expect(titleButton()).toHaveAccessibleDescription(
      'Working · Refactoring · Runs in its own worktree',
    )
    // The hover title says the same, for the pointer.
    expect(qaOne('sidebar-session-row')?.getAttribute('title')).toContain('Refactoring')
  })

  it('counts a Queen’s Workers, and how many need the person in the attention colour', () => {
    const { unmount } = renderRow(session(QUEEN), ONE_LINE)

    const count = screen.getByRole('img', { name: 'Queen Session with 3 direct Workers' })
    expect(count).toHaveTextContent('3')
    expect(count).not.toHaveClass('text-warning')
    unmount()

    renderRow(session(QUEEN), { ...ONE_LINE, workerAttention: { needYou: 2, waiting: 1 } })
    const attention = screen.getByRole('img', { name: '2 Workers need you' })
    expect(attention).toHaveTextContent('2')
    expect(attention).toHaveClass('text-warning')
    expect(titleButton()).toHaveAccessibleDescription(
      new RegExp(`2 need you · 1 waiting for ${TITLE}`),
    )
  })

  it('marks a popped-out Session with a named mark', () => {
    act(() => useSessionPopOutStore.setState({ poppedOutSessionId: SESSION_ID, known: true }))
    renderRow(session(), ONE_LINE)

    expect(screen.getByRole('img', { name: 'Popped out' })).toBeInTheDocument()
    expect(titleButton()).toHaveAccessibleDescription(/Popped out/)

    act(() => useSessionPopOutStore.setState({ poppedOutSessionId: null }))
    expect(screen.queryByRole('img', { name: 'Popped out' })).toBeNull()
  })

  it('keeps the hover actions and opens the Session from the title control', () => {
    const sessionActions = actions()
    renderRow(session(), { ...ONE_LINE, actions: sessionActions })

    const pin = screen.getByRole('button', { name: /Pin session/ })
    expect(screen.getByRole('button', { name: /Open session actions/ })).toBeInTheDocument()
    // Only the buttons take the pointer, so a press on the overlay's lead-in opens the Session.
    expect(pin.parentElement).toHaveClass('pointer-events-none', '*:pointer-events-auto')
    fireEvent.click(titleButton())
    expect(sessionActions.select).toHaveBeenCalledWith(SESSION_ID)
  })

  it('with Detailed rows draws a 3-Zone Card with the live phase in its top strip and no extra description', () => {
    setWorkingAndRefactoring()
    renderRow(session(), { detailed: true })

    expect(qaOne('sidebar-row-card-top')).not.toBeNull()
    expect(qaOne('sidebar-row-state')).toHaveTextContent('Refactoring')
    expect(qaOne('sidebar-row-one-line-tail')).toBeNull()
    expect(titleButton()).not.toHaveAttribute('aria-describedby')
    expect(qaOne('sidebar-session-row')).toHaveAttribute('data-density', 'card')
  })
})
