import { act, render, renderHook, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useBrowserPreviewFloatingStore } from '@/features/browser-preview'
import { useSessionSummaryUIStore } from '@/features/session-summary'
import { useRightSidebarCoordinator } from '@/shared/lib/right-sidebar-coordinator'
import { useSessionFloatingPreviewStatus } from '../useSessionFloatingPreviewStatus'
import { WorkspaceBrowserFloatingPreview } from '../WorkspaceBrowserFloatingPreview'
import { useWorkspacePanelStore } from '../workspace-panel-store'

const context = vi.hoisted(() => {
  const state: { sessionId: string | null } = { sessionId: 'session-1' }
  return state
})

vi.mock('@/features/chat/hooks', () => ({
  useChat: () => ({
    activeSession:
      context.sessionId === null
        ? null
        : {
            id: context.sessionId,
            workspaceKind: 'local',
            projectPath: '/repo',
          },
  }),
}))
vi.mock('@/features/sessions/hooks', () => ({ useOpenProjectPath: () => '/repo' }))
vi.mock('@/features/browser-preview/components', () => ({
  BrowserPreviewFloatingPanel: ({ suspended }: { readonly suspended: boolean }) => (
    <div data-testid="floating-preview" data-suspended={suspended} />
  ),
}))

function openFloating(ownerKey = 'session-1') {
  const store = useWorkspacePanelStore.getState()
  const { previewId } = store.openBrowser(ownerKey, 'https://example.com')
  store.hidePanel(ownerKey)
  useBrowserPreviewFloatingStore.getState().open(ownerKey, previewId)
  return previewId
}

describe('Session Summary and native floating preview coexistence', () => {
  beforeEach(() => {
    context.sessionId = 'session-1'
    localStorage.clear()
    useWorkspacePanelStore.setState({ groups: {} })
    useBrowserPreviewFloatingStore.setState({ byOwnerKey: {} })
    useSessionSummaryUIStore.setState({ panels: {} })
    useRightSidebarCoordinator.setState({ activeClaim: null })
  })

  it('reserves automatic overlay space only for the active Session materialized floating preview', () => {
    const view = renderHook(({ sessionId }) => useSessionFloatingPreviewStatus(sessionId), {
      initialProps: { sessionId: 'session-1' },
    })
    act(() => {
      openFloating('session-2')
    })
    expect(view.result.current).toBe(false)
    let previewId = ''
    act(() => {
      previewId = openFloating()
    })
    expect(view.result.current).toBe(true)
    act(() => useWorkspacePanelStore.getState().showBrowser('session-1', previewId))
    expect(view.result.current).toBe(false)
    view.rerender({ sessionId: 'session-2' })
    expect(view.result.current).toBe(true)
  })

  it('suspends and restores the retained floating preview for manual Summary without affecting another owner', () => {
    const previewId = openFloating()
    const summary = useSessionSummaryUIStore.getState()
    summary.syncPanel('session-1', { available: true, autoHidden: true, rightSidebarOpen: false })
    summary.syncPanel('session-2', { available: true, autoHidden: false, rightSidebarOpen: false })
    render(<WorkspaceBrowserFloatingPreview />)
    const preview = screen.getByTestId('floating-preview')
    expect(preview).toHaveAttribute('data-suspended', 'false')
    act(() => summary.togglePanel('session-1'))
    expect(preview).toHaveAttribute('data-suspended', 'true')
    act(() => summary.dismissTransientPanel('session-1'))
    expect(preview).toHaveAttribute('data-suspended', 'false')
    expect(useBrowserPreviewFloatingStore.getState().byOwnerKey['session-1']?.previewId).toBe(
      previewId,
    )
    expect(useWorkspacePanelStore.getState().groups['session-1']?.browserTabs).toHaveLength(1)
  })

  // Placed by the store alone, the preview made room for a Summary the user had closed in the other
  // window, for a frame on the Session's return.
  it('places the preview by the Summary choice stored in either window', () => {
    openFloating()
    const summary = useSessionSummaryUIStore.getState()
    summary.syncPanel('session-1', { available: true, autoHidden: false, rightSidebarOpen: false })
    localStorage.setItem('openwaggle:session-summary:session-1:panel', 'false')

    render(<WorkspaceBrowserFloatingPreview />)

    expect(screen.getByTestId('floating-preview')).toHaveAttribute('data-suspended', 'false')
  })

  it.each([
    { sessionId: 'session-1', ownerKey: 'session-1', foreignScope: 'session-2' },
    { sessionId: null, ownerKey: 'draft:/repo', foreignScope: 'draft:/other-repo' },
    { sessionId: null, ownerKey: 'draft:/repo', foreignScope: 'session-1' },
  ])(
    'suspends only inspector owner $ownerKey, ignoring $foreignScope, and restores the same tab',
    ({ sessionId, ownerKey, foreignScope }) => {
      context.sessionId = sessionId
      const previewId = openFloating(ownerKey)
      const coordinator = useRightSidebarCoordinator.getState()
      render(<WorkspaceBrowserFloatingPreview />)
      const preview = screen.getByTestId('floating-preview')
      act(() => coordinator.claimRoute('resources', foreignScope))
      expect(preview).toHaveAttribute('data-suspended', 'false')
      act(() => coordinator.claimRoute('resources', ownerKey))
      expect(preview).toHaveAttribute('data-suspended', 'true')
      act(() => coordinator.releaseRoute('resources', foreignScope))
      expect(preview).toHaveAttribute('data-suspended', 'true')
      act(() => coordinator.releaseRoute('resources', ownerKey))
      expect(preview).toHaveAttribute('data-suspended', 'false')
      expect(useBrowserPreviewFloatingStore.getState().byOwnerKey[ownerKey]?.previewId).toBe(
        previewId,
      )
      expect(useWorkspacePanelStore.getState().groups[ownerKey]?.browserTabs).toHaveLength(1)
    },
  )
})
