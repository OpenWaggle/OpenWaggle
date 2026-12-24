import { type ReactNode, useEffect } from 'react'
import { useChat } from '@/features/chat/hooks'
import {
  type ScheduledTasksPanelTitle,
  useScheduledTasksPanelTitle,
} from '@/features/scheduled-tasks'
import { useOpenProjectPath } from '@/features/sessions/hooks'
import {
  createSidePanelTerminal,
  terminalOwnerContext,
  useTerminalStore,
} from '@/features/terminal'
import { api } from '@/shared/lib/ipc'
import { useRightSidebarCoordinator } from '@/shared/lib/right-sidebar-coordinator'
import { RightSidebarLayout } from '@/shared/ui/RightSidebarLayout'
import { RIGHT_PANEL_SIZING } from '@/shared/ui/right-sidebar-sizing-presets'
import { useScheduledTasksPanelScope } from './right-panel/scheduled-tasks-panel-scope'
import { useUIStore } from './ui-store'
import { useBrowserPreviewOwnerRegistration } from './useBrowserPreviewOwnerRegistration'
import { useRightSidebarClaim } from './RightSidebarClaim'
import { WorkspacePanelContent } from './WorkspacePanelContent'
import { WorkspaceSurfaceTabs } from './WorkspaceSurfaceTabs'
import { useWorkspacePanelRequest } from './workspace-panel-request'
import { closeBrowserTabs } from './workspace-browser-close'
import { reconcileClosedBrowsers } from './workspace-browser-close-reconciliation'
import { newWorkspaceBrowser } from './workspace-panel-actions'
import {
  type BrowserPreviewTabState,
  useWorkspacePanelStore,
  type WorkspacePanelSurface,
} from './workspace-panel-store'

interface WorkspaceRightPanelProps {
  readonly children: ReactNode
  /** Settings pages show no Right panel; the Session's panel comes back when the user returns. */
  readonly hidden?: boolean
}

function activeBrowserForSurface(
  surface: WorkspacePanelSurface,
  tabs: readonly BrowserPreviewTabState[],
) {
  return surface?.kind === 'browser'
    ? (tabs.find((tab) => tab.id === surface.previewId) ?? null)
    : null
}

/**
 * Shell-level right panel for persistent Session surfaces. A docked terminal
 * uses a distinct renderer layout bucket while retaining the Session's one
 * runtime owner, so it can coexist with the bottom drawer without duplicate
 * PTY viewports or split lifecycle ownership.
 */
export function WorkspaceRightPanel({ children, hidden = false }: WorkspaceRightPanelProps) {
  const panel = useWorkspaceRightPanelModel()
  const scheduledTitle = useScheduledTasksPanelTitle(useScheduledTasksPanelScope())

  return (
    <RightSidebarLayout
      focusScopeKey={panel.sessionScopeKey}
      maximized={panel.maximized}
      open={!hidden && panel.activeSurface !== null}
      sizing={RIGHT_PANEL_SIZING}
      sidebar={
        <div className="flex size-full min-h-0 flex-col" data-testid="workspace-right-panel">
          {showsSurfaceHeader(panel.activeSurface) ? (
            <WorkspaceSurfaceTabs
              model={{
                activeSurface: panel.activeSurface,
                browserTabs: panel.browserTabs,
                canCreateTerminal: panel.owner.defaultCwd !== null,
                ...surfaceTitle(panel.activeSurface, panel.showProjectActions, scheduledTitle),
              }}
              actions={{
                closeBrowsers: panel.closeBrowsers,
                closePanel: panel.hidePanel,
                newBrowser: panel.newBrowser,
                newTerminal: panel.newSideTerminal,
                selectBrowser: panel.showBrowser,
                setBrowserAudioMuted: panel.setBrowserAudioMuted,
              }}
            />
          ) : null}
          <WorkspacePanelContent
            activeBrowser={panel.activeBrowser}
            activeSurface={panel.activeSurface}
            onCloseBrowser={panel.closeBrowser}
            onReturnToDrawer={panel.returnToDrawer}
            owner={panel.owner}
            session={panel.session}
            sidePanelKey={panel.sidePanelKey}
          />
        </div>
      }
      onOpenChange={(open) => {
        if (!open) panel.hidePanel()
      }}
    >
      {children}
    </RightSidebarLayout>
  )
}

/** All panels draws its own header; the other workspace surfaces share this one. */
function showsSurfaceHeader(surface: WorkspacePanelSurface) {
  return surface !== null && surface.kind !== 'all-panels'
}

function surfaceTitle(
  surface: WorkspacePanelSurface,
  showProjectActions: () => void,
  scheduledTitle: ScheduledTasksPanelTitle,
) {
  if (surface?.kind === 'project-actions') return { title: { label: 'Project Actions' } }
  if (surface?.kind === 'scheduled-tasks') return { title: scheduledTitle }
  if (surface?.kind === 'terminal') return { title: { label: 'Terminal' } }
  if (surface?.kind === 'linked-items') return { title: { label: 'Linked items' } }
  if (surface?.kind === 'action') {
    return {
      title: {
        label: 'Action output',
        backLabel: 'Project Actions',
        onBack: showProjectActions,
      },
    }
  }
  return {}
}

function useWorkspaceRightPanelModel() {
  const { activeSession } = useChat()
  const projectPath = useOpenProjectPath()
  const owner = terminalOwnerContext(activeSession, projectPath)
  const { browserTabs, hasTerminal, panelGroup, requestedSurface, sidePanelKey } =
    useWorkspacePanelRequest(owner.ownerKey)
  const { activeSurface, sessionScopeKey } = useCoordinatedWorkspaceSurface(
    owner.ownerKey,
    requestedSurface,
  )
  const maximized = panelGroup?.maximized ?? false
  const activeBrowser = activeBrowserForSurface(activeSurface, browserTabs)
  const showToast = useUIStore((state) => state.showToast)
  useCurrentBrowserPreview(owner.ownerKey, panelGroup?.activeSurface ?? null, browserTabs)

  const returnToDrawer = () => {
    if (owner.ownerKey.length === 0 || sidePanelKey.length === 0) return
    useTerminalStore.getState().moveAllTabs(sidePanelKey, owner.ownerKey)
    useWorkspacePanelStore.getState().hideTerminal(owner.ownerKey)
  }

  const closeBrowsers = async (previewIds: readonly string[]) => {
    const ids = new Set(previewIds)
    const targets = browserTabs.filter((tab) => ids.has(tab.id))
    if (targets.length === 0) return
    try {
      const { closedIds, errors } = await closeBrowserTabs(targets)
      errors.push(...reconcileClosedBrowsers(owner.ownerKey, closedIds))
      if (errors.length > 0) throw errors[0]
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Browser tabs could not close.', 'error')
    }
  }
  const closeBrowser = (previewId: string) => void closeBrowsers([previewId])

  const hidePanel = () => useWorkspacePanelStore.getState().hidePanel(owner.ownerKey)
  const newBrowser = () => void newWorkspaceBrowser(owner.ownerKey)
  const newSideTerminal = () => createSidePanelTerminal(owner.ownerKey, owner.defaultCwd)
  const setBrowserAudioMuted = (previewId: string, audioMuted: boolean) => {
    void api
      .setBrowserPreviewAudioMuted(previewId, audioMuted)
      .then((state) => {
        useWorkspacePanelStore.getState().updateBrowser(state.ownerKey, state.previewId, {
          audioMuted: state.audioMuted,
          audible: state.audible,
          favicon: state.favicon,
          controller: state.controller,
        })
      })
      .catch((error: unknown) => {
        showToast(
          error instanceof Error ? error.message : 'Browser tab audio could not change.',
          'error',
        )
      })
  }

  return {
    activeBrowser,
    activeSurface,
    browserTabs,
    closeBrowser,
    closeBrowsers: (previewIds: readonly string[]) => void closeBrowsers(previewIds),
    hasTerminal,
    hidePanel,
    maximized,
    newBrowser,
    newSideTerminal,
    owner,
    returnToDrawer,
    sessionScopeKey,
    session: activeSession,
    setBrowserAudioMuted,
    showBrowser: (previewId: string) =>
      useWorkspacePanelStore.getState().showBrowser(owner.ownerKey, previewId),
    showTerminal: () => useWorkspacePanelStore.getState().showTerminal(owner.ownerKey),
    showProjectActions: () =>
      useWorkspacePanelStore.getState().showIndexSurface(owner.ownerKey, 'project-actions'),
    sidePanelKey,
  }
}

function useCurrentBrowserPreview(
  ownerKey: string,
  selectedSurface: WorkspacePanelSurface,
  tabs: readonly BrowserPreviewTabState[],
) {
  const selectedPreviewId =
    selectedSurface?.kind === 'browser' &&
    tabs.some((tab) => tab.id === selectedSurface.previewId && tab.kind === 'preview')
      ? selectedSurface.previewId
      : null
  useBrowserPreviewOwnerRegistration(ownerKey, selectedPreviewId)
}

/**
 * Shows the owner's requested surface while it holds the right side. The claim is derived during
 * render (useRightSidebarClaim), so a Session switch hands the side from one owner to the next in
 * the same commit; the effect then moves the stored claim in one update.
 */
function useCoordinatedWorkspaceSurface(ownerKey: string, requestedSurface: WorkspacePanelSurface) {
  const { claim, sessionScopeKey } = useRightSidebarClaim()
  const requested = requestedSurface !== null
  const storedClaim = useRightSidebarCoordinator((state) => state.activeClaim)

  // The stored claim is a dependency: a request a route claim kept waiting binds once it goes.
  useEffect(() => {
    useRightSidebarCoordinator.getState().bindWorkspace({ ownerKey, requested })
  }, [ownerKey, requested, storedClaim])
  useEffect(() => () => useRightSidebarCoordinator.getState().unbindWorkspace(), [])

  return {
    activeSurface:
      claim?.kind === 'workspace' && claim.ownerKey === ownerKey ? requestedSurface : null,
    sessionScopeKey,
  }
}
