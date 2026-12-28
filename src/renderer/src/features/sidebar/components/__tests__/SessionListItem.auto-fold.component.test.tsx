import { SessionId } from '@shared/types/brand'
import { screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NOTIFICATION_MUTED_LABEL } from '@/features/desktop-notifications/components'
import { useGitStore } from '@/features/git'
import { usePreferencesStore } from '@/features/settings/state'
import { useSessionStatusStore } from '@/features/sessions/state'
import { useTerminalActivityStore } from '@/features/terminal'
import { DEFAULT_ROW_DISPLAY_PREFS } from '../../state/sidebar-view-fields'
import { useSidebarViewStore } from '../../state/sidebar-view-store'
import {
  qaOne,
  renderRow,
  SESSION_ID,
  session,
  status,
  WORKTREE,
} from './SessionListItem.two-line.test-utils'

const { isSessionPoppedOutMock } = vi.hoisted(() => ({
  isSessionPoppedOutMock: vi.fn(() => false),
}))

vi.mock('@/features/session-pop-out', () => ({
  useIsSessionPoppedOut: isSessionPoppedOutMock,
}))

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    getGitStatus: vi.fn(),
    listGitBranches: vi.fn(),
    onGitWorkingTreeChanged: () => () => {},
  },
}))

describe('SessionListItem auto-fold guards and focus visibility', () => {
  beforeEach(() => {
    isSessionPoppedOutMock.mockReturnValue(false)
    usePreferencesStore.setState(usePreferencesStore.getInitialState())
    useGitStore.setState({ statusByWorkingPath: {} })
    useSessionStatusStore.setState({
      statuses: new Map(),
      completedAt: new Map(),
      lastVisitedAt: new Map(),
      phases: new Map(),
    })
    useTerminalActivityStore.getState().reset()
    useSidebarViewStore.setState({
      rowDisplayPrefs: { ...DEFAULT_ROW_DISPLAY_PREFS, autoFoldQuietIdle: true },
    })
  })

  it('keeps idle cards unfolded when active, carrying a pinned shortcut, a pinned Worker parent, worktree diff, or Queen Workers', () => {
    const active = renderRow(session(), { highlight: 'active' })
    expect(qaOne('sidebar-session-row')).toHaveAttribute('data-density', 'card')
    active.unmount()

    const pinnedShortcut = renderRow(session(), {
      isPinned: true,
      pinnedRow: {
        projectLabel: '',
        shortcutIndex: 0,
        draggable: false,
        onMoveUp: null,
        onMoveDown: null,
      },
    })
    expect(qaOne('sidebar-session-row')).toHaveAttribute('data-density', 'card')
    pinnedShortcut.unmount()

    const pinnedWorker = renderRow(
      session({
        lineage: {
          role: 'worker',
          hiveRootSessionId: SessionId('queen-1'),
          parentSessionId: SessionId('queen-1'),
          parentTitle: 'Queen',
          directWorkerCount: 0,
          activeDirectWorkerCount: 0,
          agentDefinitionName: 'explorer',
        },
      }),
      {
        isPinned: true,
        pinnedRow: {
          projectLabel: '',
          shortcutIndex: null,
          draggable: false,
          onMoveUp: null,
          onMoveDown: null,
        },
      },
    )
    expect(qaOne('sidebar-session-row')).toHaveAttribute('data-density', 'card')
    pinnedWorker.unmount()

    const queen = renderRow(
      session({
        lineage: {
          role: 'queen',
          directWorkerCount: 2,
          activeDirectWorkerCount: 0,
          agentDefinitionName: 'coordinator',
        },
      }),
    )
    expect(qaOne('sidebar-session-row')).toHaveAttribute('data-density', 'card')
    queen.unmount()

    useGitStore.setState({
      statusByWorkingPath: {
        [WORKTREE]: {
          status: status({ branch: 'feat/wt', additions: 5, deletions: 1, clean: false }),
          isLoading: false,
          error: null,
        },
      },
    })
    renderRow(session({ workspaceKind: 'worktree', worktreePath: WORKTREE }))
    expect(qaOne('sidebar-session-row')).toHaveAttribute('data-density', 'card')
  })

  it('keeps an idle popped-out card unfolded so the Popped out indicator remains visible', () => {
    isSessionPoppedOutMock.mockReturnValue(true)

    renderRow(session())

    expect(qaOne('sidebar-session-row')).toHaveAttribute('data-density', 'card')
    expect(qaOne('sidebar-row-popped-out')).not.toBeNull()
  })

  it('keeps a muted Chat unfolded and renders its muted notification indicator', () => {
    const initial = usePreferencesStore.getInitialState()
    usePreferencesStore.setState({
      ...initial,
      settings: {
        ...initial.settings,
        desktopNotifications: {
          ...initial.settings.desktopNotifications,
          mutedSessionIds: [String(SESSION_ID)],
        },
      },
    })

    renderRow(session({ projectPath: null }), { density: 'compact' })

    expect(qaOne('sidebar-session-row')).toHaveAttribute('data-density', 'compact')
    expect(qaOne('sidebar-row-line2')).not.toBeNull()
    expect(screen.getByRole('img', { name: NOTIFICATION_MUTED_LABEL })).toBeInTheDocument()
  })

  it('renders attention pills as non-interactive spans so rows do not duplicate the activation button', () => {
    useSessionStatusStore.setState({
      statuses: new Map([[SESSION_ID, 'awaiting-input']]),
      completedAt: new Map(),
      lastVisitedAt: new Map(),
      phases: new Map(),
    })

    const card = renderRow(session(), { density: 'card' })
    expect(qaOne('sidebar-row-state')?.tagName).toBe('SPAN')
    card.unmount()

    renderRow(session(), { density: 'compact' })
    expect(qaOne('sidebar-row-state')?.tagName).toBe('SPAN')
  })

  it('keeps Compact status pills and 3-Zone timestamps visible when the title button is focused', () => {
    useSessionStatusStore.setState({
      statuses: new Map([[SESSION_ID, 'working']]),
      completedAt: new Map(),
      lastVisitedAt: new Map(),
      phases: new Map(),
    })

    const compact = renderRow(session(), { density: 'compact' })
    expect(qaOne('sidebar-row-state')?.className).not.toContain('group-focus-within:opacity-0')
    expect(qaOne('sidebar-row-hover-actions')?.className).not.toContain(
      'group-focus-within:opacity-100',
    )
    compact.unmount()

    renderRow(session(), { density: 'card' })
    expect(qaOne('sidebar-row-when')?.className).not.toContain('group-focus-within:opacity-0')
  })
})
