import { SessionId, SessionNodeId } from '@shared/types/brand'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useGitStore } from '@/features/git'
import { useSessionStatusStore } from '@/features/sessions/state'
import { useTerminalActivityStore } from '@/features/terminal'
import { DEFAULT_ROW_DISPLAY_PREFS } from '../../state/sidebar-view-fields'
import { useSidebarViewStore } from '../../state/sidebar-view-store'
import { SessionListItem } from '../SessionListItem'
import {
  actions,
  branch,
  PROJECT,
  qa,
  qaOne,
  renderRow,
  SESSION_ID,
  session,
  status,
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

describe('three-zone session card', () => {
  beforeEach(() => {
    useGitStore.setState({ statusByWorkingPath: {} })
    useSessionStatusStore.setState({
      statuses: new Map(),
      completedAt: new Map(),
      lastVisitedAt: new Map(),
      phases: new Map(),
    })
    useTerminalActivityStore.getState().reset()
    useSidebarViewStore.setState({
      rowDisplayPrefs: { ...DEFAULT_ROW_DISPLAY_PREFS, autoFoldQuietIdle: false },
    })
  })

  it('auto-folds a quiet idle card to one compact line when autoFoldQuietIdle is enabled', () => {
    useSidebarViewStore.setState({
      rowDisplayPrefs: { ...DEFAULT_ROW_DISPLAY_PREFS, autoFoldQuietIdle: true },
    })
    renderRow()

    expect(qaOne('sidebar-session-row')).toHaveAttribute('data-density', 'folded')
    expect(qaOne('sidebar-row-card-top')).toBeNull()
    expect(qaOne('sidebar-row-line2')).toBeNull()
  })

  it('renders a top status strip, full-width title, and bottom telemetry bar when telemetry exists', () => {
    useGitStore.setState({
      statusByWorkingPath: {
        [PROJECT]: { status: status({ branch: 'main' }), isLoading: false, error: null },
      },
    })
    renderRow()

    expect(qaOne('sidebar-row-card-top')).not.toBeNull()
    expect(qaOne('sidebar-row-title-line')).not.toBeNull()
    expect(qaOne('sidebar-row-line2')).not.toBeNull()
  })

  it('gives the title the whole of the title line', () => {
    renderRow()

    const title = qaOne('sidebar-row-title')
    expect(title?.textContent).toBe(TITLE)
    expect(qaOne('sidebar-row-title-line')?.children).toHaveLength(1)
  })

  it('places the clickable Queen Worker pill on the telemetry bar without taking title width', () => {
    useSessionStatusStore.setState({
      statuses: new Map([[SESSION_ID, 'working']]),
      completedAt: new Map(),
      lastVisitedAt: new Map(),
      phases: new Map(),
    })
    renderRow(
      session({
        lineage: {
          role: 'queen',
          directWorkerCount: 3,
          activeDirectWorkerCount: 2,
          agentDefinitionName: 'coordinator',
        },
      }),
    )

    const lineage = screen.getByRole('button', {
      name: /Queen Session · .*3 direct Workers/,
    })
    expect(qaOne('sidebar-row-title-line')?.contains(lineage)).toBe(false)
    expect(qaOne('sidebar-row-title-line')?.children).toHaveLength(1)
    expect(qaOne('sidebar-row-line2')?.contains(lineage)).toBe(true)
  })

  it('keeps the timestamp out of the hover-revealed container', () => {
    renderRow()

    const when = qaOne('sidebar-row-when')
    const pin = screen.getByRole('button', { name: /Pin session/ })
    const hoverContainer = pin.parentElement

    expect(when?.textContent).toBe('4h')
    expect(hoverContainer).not.toBeNull()
    expect(hoverContainer?.contains(when ?? null)).toBe(false)
    expect(qaOne('sidebar-row-card-top')?.contains(when ?? null)).toBe(true)
  })

  it('shows the compact age, not a sentence', () => {
    renderRow({ ...session(), updatedAt: Date.now() - 30 * 60 * 1000 })

    expect(qaOne('sidebar-row-when')?.textContent).toBe('30m')
  })

  describe('telemetry and provenance', () => {
    it('shows the monospace branch slug on the telemetry bar', () => {
      useGitStore.setState({
        statusByWorkingPath: {
          [PROJECT]: {
            status: status({ branch: 'feat/sidebar-remodel' }),
            isLoading: false,
            error: null,
          },
        },
      })

      renderRow()

      const branchEl = qaOne('sidebar-row-branch')
      expect(branchEl).not.toBeNull()
      expect(branchEl?.textContent).toBe('feat/sidebar-remodel')
      expect(branchEl).toHaveAttribute('title', 'Branch: feat/sidebar-remodel')
    })

    it('shows worktree line diff delta on worktree sessions and omits it on local checkouts', () => {
      useGitStore.setState({
        statusByWorkingPath: {
          [WORKTREE]: {
            status: status({ branch: 'feat/wt', additions: 42, deletions: 9, clean: false }),
            isLoading: false,
            error: null,
          },
          [PROJECT]: {
            status: status({ branch: 'main', additions: 42, deletions: 9, clean: false }),
            isLoading: false,
            error: null,
          },
        },
      })

      const { unmount } = renderRow(session({ workspaceKind: 'worktree', worktreePath: WORKTREE }))
      expect(qaOne('sidebar-row-worktree-diff')?.textContent).toBe('+42-9')
      unmount()

      renderRow(session({ workspaceKind: 'local', worktreePath: WORKTREE }))
      expect(qaOne('sidebar-row-worktree-diff')).toBeNull()
    })

    it('counts conversation branches when there is more than one', () => {
      renderRow(session({ branches: [branch('main'), branch('alt')] }))

      const indicator = screen.getByRole('img', { name: '2 conversation branches' })
      expect(indicator.textContent).toBe('2')
    })

    it('says nothing for a single conversation branch', () => {
      renderRow(session({ branches: [branch('main')] }))

      expect(screen.queryByRole('img', { name: /conversation branches/ })).not.toBeInTheDocument()
    })

    it('shows one semantic running status per terminal with an observed subprocess', () => {
      useTerminalActivityStore.getState().applySnapshot({
        revision: 1,
        summaries: [
          {
            ownerKey: String(SESSION_ID),
            terminalId: 'main',
            activityStatus: 'running',
            processName: 'pnpm',
            ports: [],
            projectActionPending: false,
          },
          {
            ownerKey: String(SESSION_ID),
            terminalId: 'side',
            activityStatus: 'idle',
            processName: null,
            ports: [],
            projectActionPending: false,
          },
          {
            ownerKey: String(SESSION_ID),
            terminalId: 'right',
            activityStatus: 'unknown',
            processName: null,
            ports: [],
            projectActionPending: false,
          },
        ],
        truncated: false,
      })

      renderRow()

      const indicator = screen.getByRole('img', { name: '1 running terminal' })
      expect(indicator).toHaveTextContent('1')
      expect(indicator.className).toContain('text-progress')
    })

    it('shows the persisted fork source', () => {
      renderRow(
        session({
          derivation: {
            sourceSessionId: SessionId('session-source'),
            sourceTitle: 'Original investigation',
            sourceNodeId: SessionNodeId('node-source'),
            position: 'at',
          },
        }),
      )

      expect(
        screen.getByRole('img', { name: 'Cloned from Original investigation' }),
      ).toBeInTheDocument()
    })

    /** No Globe: a remote Workspace kind does not exist. See ADR 0020. */
    it('never shows a remote indicator', () => {
      renderRow(session({ workspaceKind: 'worktree' }))

      expect(screen.queryByRole('img', { name: /[Rr]emote/ })).not.toBeInTheDocument()
    })

    it('shows divergence and no changed-file count', () => {
      useGitStore.setState({
        statusByWorkingPath: {
          [PROJECT]: {
            status: status({ clean: false, filesChanged: 57, ahead: 2 }),
            isLoading: false,
            error: null,
          },
        },
      })

      renderRow()

      expect(screen.getByRole('img', { name: '2 commits ahead' })).toBeInTheDocument()
      expect(document.body.textContent).not.toContain('57')
    })
  })

  describe('Signal vs. Motion state grammar', () => {
    const seedStatus = (state: 'working' | 'awaiting-input' | 'error', phase?: 'Refactoring') => {
      useSessionStatusStore.setState({
        statuses: new Map([[SESSION_ID, state]]),
        completedAt: new Map(),
        lastVisitedAt: new Map(),
        phases: phase ? new Map([[SESSION_ID, phase]]) : new Map(),
      })
    }

    it('names the state in words, so colour is never the only cue', () => {
      seedStatus('error')
      renderRow()
      expect(qaOne('sidebar-row-state')?.textContent).toContain('Error')
    })

    it('applies the Needs Me directional tint class only to attention rows', () => {
      seedStatus('awaiting-input')
      renderRow()
      expect(qaOne('sidebar-session-row')?.className).toContain('sidebar-card-needs-me')
      expect(qaOne('sidebar-row-state')?.textContent).toContain('Needs you')
    })

    it('leaves an in-flight row neutral and adds the bottom shimmer hairline', () => {
      seedStatus('working')
      const { container } = renderRow()
      expect(qaOne('sidebar-session-row')?.className).not.toContain('sidebar-card-needs-me')
      expect(container.querySelector('.sidebar-card-shimmer')).not.toBeNull()
    })

    it('names the agent phase in the top strip of an in-flight card', () => {
      seedStatus('working', 'Refactoring')
      renderRow()
      expect(qaOne('sidebar-row-state')?.textContent).toContain('Refactoring')
    })

    /** A phase on a finished or paused run would describe work that is not currently running. */
    it('hides the phase once the run is awaiting input', () => {
      seedStatus('awaiting-input', 'Refactoring')
      renderRow()
      expect(qaOne('sidebar-row-state')?.textContent).not.toContain('Refactoring')
    })

    it('says nothing as a status pill for an idle session', () => {
      renderRow()
      expect(qa('sidebar-row-state')).toHaveLength(0)
    })
  })

  describe('keyboard', () => {
    it('exposes the title, inspect, pin, archive, and menu actions as real buttons', () => {
      renderRow()

      expect(screen.getByRole('button', { name: TITLE })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Inspect session/ })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Pin session/ })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Archive session/ })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Open session actions/ })).toBeInTheDocument()
    })

    it('selects the session from the keyboard', () => {
      const sessionActions = actions()
      render(
        <ul>
          <SessionListItem session={session()} actions={sessionActions} detailed />
        </ul>,
      )

      fireEvent.click(screen.getByRole('button', { name: TITLE }))

      expect(sessionActions.select).toHaveBeenCalledWith(SESSION_ID)
    })
  })
})
