import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useGitStore } from '@/features/git'
import { navigationKeepsRequestedPanel } from '@/shared/lib/session-switch-panel'
import { useUIStore } from '@/shell/ui-store'
import type { useSessionRowStatus } from '../../hooks/useSessionRowStatus'
import { NO_QUEEN_WORKER_ATTENTION } from '../../lib/worker-attention'
import { SessionRowHoverInspector } from '../SessionRowHoverInspector'
import {
  actions,
  PROJECT,
  SESSION_ID,
  session,
  status,
} from './SessionListItem.two-line.test-utils'

const {
  navigateMock,
  showWholeHiveMock,
  copyToClipboardMock,
  hasActiveWorkspaceRightPanelMock,
  closeWorkspaceRightPanelMock,
  isSessionPoppedOutMock,
} = vi.hoisted(() => ({
  navigateMock: vi.fn(),
  showWholeHiveMock: vi.fn(),
  copyToClipboardMock: vi.fn(),
  hasActiveWorkspaceRightPanelMock: vi.fn(() => false),
  closeWorkspaceRightPanelMock: vi.fn(),
  isSessionPoppedOutMock: vi.fn(() => false),
}))

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigateMock,
}))

vi.mock('@/features/hive-panel', () => ({
  showWholeHive: showWholeHiveMock,
}))

vi.mock('@/features/session-pop-out', () => ({
  useIsSessionPoppedOut: isSessionPoppedOutMock,
}))

vi.mock('@/shell/workspace-panel-actions', () => ({
  hasActiveWorkspaceRightPanel: hasActiveWorkspaceRightPanelMock,
  closeWorkspaceRightPanel: closeWorkspaceRightPanelMock,
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    copyToClipboard: copyToClipboardMock,
  }),
}))

type RowStatus = ReturnType<typeof useSessionRowStatus>

function makeRowStatus() {
  const rowStatus: RowStatus = {
    state: 'idle',
    stateLabel: '',
    stateColorVar: 'var(--color-text-muted)',
    rowColorVar: 'var(--color-text-muted)',
    isInFlight: false,
    isAttention: false,
    phase: null,
    runStartedAt: undefined,
    lastTurnDurationMs: undefined,
    StatusIcon: null,
    animateClass: null,
    hasInterruptedRun: false,
  }
  return rowStatus
}

describe('SessionRowHoverInspector', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useGitStore.setState({
      statusByWorkingPath: {
        [PROJECT]: { status: status({ branch: 'feat/tabs' }), isLoading: false, error: null },
      },
    })
    isSessionPoppedOutMock.mockReturnValue(false)
    useUIStore.setState({ toastData: null, toastMessage: null })
    useChatStore.setState({ activeSessionId: null })
    hasActiveWorkspaceRightPanelMock.mockReturnValue(false)
  })

  it('copies the branch, pops out a normal session, and archives via actions', () => {
    const rowActions = actions()
    const onClose = vi.fn()

    render(
      <SessionRowHoverInspector
        session={session()}
        status={makeRowStatus()}
        workerAttention={NO_QUEEN_WORKER_ATTENTION}
        actions={rowActions}
        onClose={onClose}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Copy branch' }))
    expect(copyToClipboardMock).toHaveBeenCalledWith('feat/tabs')
    expect(useUIStore.getState().toastMessage).toBe('Copied branch “feat/tabs”')

    fireEvent.click(screen.getByRole('button', { name: 'Pop out' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(rowActions.popOut).toHaveBeenCalledWith(SESSION_ID)

    fireEvent.click(screen.getByRole('button', { name: 'Archive' }))
    expect(onClose).toHaveBeenCalledTimes(2)
    expect(rowActions.archive).toHaveBeenCalledWith(SESSION_ID)
  })

  it('shows Return to app for an already popped-out session and selects it', () => {
    const rowActions = actions()
    const onClose = vi.fn()
    isSessionPoppedOutMock.mockReturnValue(true)

    render(
      <SessionRowHoverInspector
        session={session()}
        status={makeRowStatus()}
        workerAttention={NO_QUEEN_WORKER_ATTENTION}
        actions={rowActions}
        onClose={onClose}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Return to app' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(rowActions.select).toHaveBeenCalledWith(SESSION_ID)
    expect(rowActions.popOut).not.toHaveBeenCalled()
  })

  it('opens the Hive panel keeping requested panel, clearing stale panel keys, hiding workspace panel, and using singular Worker grammar', () => {
    const rowActions = actions()
    const onClose = vi.fn()
    hasActiveWorkspaceRightPanelMock.mockReturnValue(true)

    interface PanelSearch {
      readonly diff?: string
      readonly filePath?: string
      readonly panel?: string
    }
    let keptPanelDuringNavigate = false
    let resolvedSearch: PanelSearch | undefined
    navigateMock.mockImplementation(
      (opts: { readonly search?: (prev: PanelSearch) => PanelSearch }) => {
        keptPanelDuringNavigate = navigationKeepsRequestedPanel()
        resolvedSearch = opts.search?.({ diff: 'working', filePath: '/a.ts', panel: 'diff' })
      },
    )

    const queenSession: SessionSummary = session({
      id: SessionId(String(SESSION_ID)),
      lineage: {
        role: 'queen',
        directWorkerCount: 1,
        activeDirectWorkerCount: 0,
        agentDefinitionName: 'coordinator',
      },
    })

    render(
      <SessionRowHoverInspector
        session={queenSession}
        status={makeRowStatus()}
        workerAttention={NO_QUEEN_WORKER_ATTENTION}
        actions={rowActions}
        onClose={onClose}
      />,
    )

    expect(screen.getByText('1 Worker')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Open Hive' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(showWholeHiveMock).toHaveBeenCalledTimes(1)
    expect(closeWorkspaceRightPanelMock).toHaveBeenCalledWith(String(SESSION_ID))
    expect(useChatStore.getState().activeSessionId).toBe(SESSION_ID)
    expect(keptPanelDuringNavigate).toBe(true)
    expect(resolvedSearch).toMatchObject({
      diff: undefined,
      filePath: undefined,
      panel: 'hive',
    })
  })
})
