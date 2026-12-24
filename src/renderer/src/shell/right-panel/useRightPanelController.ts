import { match } from '@openwaggle/ts-match'
import { useRouterState } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'
import { terminalSidePanelLayoutKey, useTerminalStore } from '@/features/terminal'
import { api } from '@/shared/lib/ipc'
import { showHiveRunningOnly, showWholeHive } from '@/features/hive-panel'
import {
  parseExtensionRightPanelSurfaceId,
  type RightPanelSurfaceId,
  registerRightPanelController,
} from '@/shared/lib/right-panel-surfaces'
import {
  DIFF_RIGHT_SIDEBAR_REQUEST,
  extensionRightSidebarRequest,
  HIVE_RIGHT_SIDEBAR_REQUEST,
  SESSION_TREE_RIGHT_SIDEBAR_REQUEST,
  useRightSidebarCoordinator,
  workspaceFileRightSidebarRequest,
} from '@/shared/lib/right-sidebar-coordinator'
import { EXTENSION_SIDE_PANEL_ROUTE_PANEL, useUIStore } from '../ui-store'
import { showWorkspaceBrowser } from '../workspace-panel-actions'
import { useWorkspacePanelStore } from '../workspace-panel-store'
import { sessionRightPanelMemory, useRightPanelRailStore } from './right-panel-rail-store'
import type { RightPanelModel } from './useRightPanelModel'
import { useSessionPanelMemory } from './useSessionPanelMemory'
import { useRightPanelRouteNavigation } from './useRightPanelRouteNavigation'

const FILE_LOOKUP_LIMIT = 50

async function existingWorkspaceFile(workingPath: string | null, path: string | null) {
  if (workingPath === null || path === null) return null
  try {
    const files = await api.searchWorkspaceFiles(workingPath, path, FILE_LOOKUP_LIMIT)
    return Array.isArray(files) && files.some((file) => file.path === path) ? path : null
  } catch {
    return null
  }
}

function useRouteFileTarget() {
  return useRouterState({
    select: (state) =>
      state.location.search.panel === 'file' && typeof state.location.search.filePath === 'string'
        ? state.location.search.filePath
        : null,
  })
}

/** The owner's side Terminal is hidden and still has a tab to show. */
function hiddenSideTerminal(ownerKey: string) {
  const group = useWorkspacePanelStore.getState().groups[ownerKey]
  if (group === undefined || group.panelOpen || group.activeSurface?.kind !== 'terminal') {
    return false
  }
  const sideTabs = useTerminalStore.getState().groups[terminalSidePanelLayoutKey(ownerKey)]?.tabs
  return (sideTabs?.length ?? 0) > 0
}

function useRouteHasPanel() {
  return useRouterState({
    select: (state) =>
      state.location.search.panel !== undefined || state.location.search.diff === 1,
  })
}

/**
 * Bumps on every surface request and Session switch, so a slow Files lookup cannot override a
 * later choice or navigate back to the Session it started in.
 */
function useSurfaceRequests(sessionKey: string | null) {
  const surfaceRequestRef = useRef({ sessionKey, request: 0 })
  useEffect(() => {
    surfaceRequestRef.current = { sessionKey, request: surfaceRequestRef.current.request + 1 }
  }, [sessionKey])
  return surfaceRequestRef
}

function openExtensionSurface(input: {
  readonly id: RightPanelSurfaceId
  readonly model: RightPanelModel
  readonly route: ReturnType<typeof useRightPanelRouteNavigation>
  readonly hideWorkspacePanel: () => void
}) {
  const { id, model, route } = input
  const identity = parseExtensionRightPanelSurfaceId(id)
  const panel = model.extensionPanels.find((candidate) => candidate.id === id)
  if (identity === null || panel === undefined) return
  input.hideWorkspacePanel()
  route.open(
    {
      panel: EXTENSION_SIDE_PANEL_ROUTE_PANEL,
      sidePanelExtensionId: panel.extensionId,
      sidePanelId: panel.sidePanelId,
      sidePanelPackagePath: panel.packagePath,
      sidePanelContentHash: panel.contentHash,
    },
    extensionRightSidebarRequest(panel.extensionId, panel.sidePanelId),
  )
}

/**
 * The inspector on one of the routed Session's requests, from a list outside the route; false
 * when the route has no Session.
 */
function showChangeRequestRoute(
  route: ReturnType<typeof useRightPanelRouteNavigation>,
  ownerKey: string,
  url: string,
) {
  if (route.sessionId === null) return false
  if (useWorkspacePanelStore.getState().groups[ownerKey]?.panelOpen === true) {
    useWorkspacePanelStore.getState().hidePanel(ownerKey)
  }
  route.open(
    { panel: 'change-request', changeRequestUrl: url, changeRequestSessionId: route.sessionId },
    'change-request',
  )
  return true
}

/**
 * What the Right panel toggle opens for a closed panel: the Session's hidden side Terminal while
 * it still has tabs, else its remembered surface, else All panels.
 */
function rememberedPanelTarget(model: RightPanelModel) {
  const memory = sessionRightPanelMemory(model.sessionKey)
  // A side Terminal has no rail icon; bring it back when it still has tabs to show.
  if (memory.terminal && hiddenSideTerminal(model.ownerKey)) return 'side-terminal' as const
  const remembered = memory.surface ?? useRightPanelRailStore.getState().lastSurface
  const target = model.surfaces.find(
    (surface) => surface.id === remembered && surface.disabledReason === null,
  )
  return target?.id ?? 'all-panels'
}

/**
 * Implements Right panel surface commands for the mounted chat context and keeps each
 * Session's panel memory (ADR 0043). Mounted once, beside the Panel rail.
 */
export function useRightPanelController(model: RightPanelModel, workingPath: string | null) {
  const route = useRightPanelRouteNavigation()
  const showToast = useUIStore((state) => state.showToast)
  const routeFilePath = useRouteFileTarget()
  const routeHasPanel = useRouteHasPanel()
  const { ownerKey, sessionKey, shown } = model
  const surfaceRequestRef = useSurfaceRequests(sessionKey)

  function hideWorkspacePanel() {
    if (useWorkspacePanelStore.getState().groups[ownerKey]?.panelOpen === true) {
      useWorkspacePanelStore.getState().hidePanel(ownerKey)
    }
  }

  /** Drops a route surface, including one covered by the guided action panel, from the URL. */
  function clearRoutePanel() {
    const claim = useRightSidebarCoordinator.getState().activeClaim
    const coveredRoute = claim?.kind === 'action-panel' && claim.previous?.kind === 'route'
    if (claim?.kind === 'route' || coveredRoute || routeHasPanel) route.close()
  }

  function closePanel() {
    // A Files lookup still in flight must not reopen the panel the user just closed.
    surfaceRequestRef.current = {
      ...surfaceRequestRef.current,
      request: surfaceRequestRef.current.request + 1,
    }
    const coordinator = useRightSidebarCoordinator.getState()
    if (coordinator.activeClaim?.kind === 'action-panel') coordinator.releaseActionPanel()
    if (useRightSidebarCoordinator.getState().activeClaim?.kind === 'route') route.close()
    hideWorkspacePanel()
  }

  function openFiles(request: number) {
    const remembered = sessionRightPanelMemory(sessionKey).lastFilePath
    // The check runs before anything closes, so switching to Files never flashes a closed panel.
    void existingWorkspaceFile(workingPath, remembered).then((filePath) => {
      if (request !== surfaceRequestRef.current.request) return
      hideWorkspacePanel()
      if (filePath === null) {
        route.open({ panel: 'file' }, workspaceFileRightSidebarRequest('', null))
        return
      }
      route.open({ panel: 'file', filePath }, workspaceFileRightSidebarRequest(filePath, null))
    })
  }

  function showSurface(id: RightPanelSurfaceId) {
    const entry = model.surfaces.find((surface) => surface.id === id)
    if (entry === undefined) return
    if (entry.disabledReason !== null) {
      showToast(entry.disabledReason)
      return
    }
    if (entry.extension !== null) useRightPanelRailStore.getState().acknowledge([id])
    const request = surfaceRequestRef.current.request + 1
    surfaceRequestRef.current = { ...surfaceRequestRef.current, request }
    match(id)
      .with('changes', () => {
        hideWorkspacePanel()
        route.open({ panel: 'diff' }, DIFF_RIGHT_SIDEBAR_REQUEST)
      })
      .with('session-tree', () => {
        hideWorkspacePanel()
        route.open({ panel: 'session-tree' }, SESSION_TREE_RIGHT_SIDEBAR_REQUEST)
      })
      .with('hive', () => {
        // Every way to the Hive panel shows the whole Hive; only `showRunningWorkers` filters it.
        showWholeHive()
        hideWorkspacePanel()
        route.open({ panel: 'hive' }, HIVE_RIGHT_SIDEBAR_REQUEST)
      })
      .with('resources', () => {
        hideWorkspacePanel()
        route.open({ panel: 'resources', resourceView: 'sources' }, 'resources')
      })
      .with('files', () => openFiles(request))
      .with('browser', () => {
        clearRoutePanel()
        showWorkspaceBrowser(ownerKey)
      })
      .with('project-actions', 'scheduled-tasks', 'linked-items', (kind) => {
        clearRoutePanel()
        useWorkspacePanelStore.getState().showIndexSurface(ownerKey, kind)
      })
      .with('all-panels', () => {
        clearRoutePanel()
        useRightPanelRailStore
          .getState()
          .acknowledge(model.extensionPanels.map((panel) => panel.id))
        useWorkspacePanelStore.getState().showIndexSurface(ownerKey, 'all-panels')
      })
      .otherwise(() => openExtensionSurface({ id, model, route, hideWorkspacePanel }))
  }

  function toggleSurface(id: RightPanelSurfaceId) {
    if (shown.open && shown.shown === id) {
      closePanel()
      return
    }
    // showSurface keeps a disabled surface closed and says why, for shortcuts and the rail alike.
    showSurface(id)
  }

  function togglePanel() {
    if (shown.open) {
      closePanel()
      return
    }
    const target = rememberedPanelTarget(model)
    if (target === 'side-terminal') useWorkspacePanelStore.getState().showTerminal(ownerKey)
    else showSurface(target)
  }

  /** The Hive panel with only the open Session's Running Workers: its header's link (#639). */
  function showRunningWorkers() {
    showSurface('hive')
    // A missing or disabled Hive panel stays closed, so no filter waits for a later way in.
    const hive = model.surfaces.find((surface) => surface.id === 'hive')
    if (sessionKey !== null && hive?.disabledReason === null) showHiveRunningOnly(sessionKey)
  }

  const showChangeRequest = (url: string) => showChangeRequestRoute(route, ownerKey, url)
  const controller = { toggleSurface, showSurface, showRunningWorkers, togglePanel, closePanel }
  useEffect(() => registerRightPanelController({ ...controller, showChangeRequest }))
  useSessionPanelMemory({ model, routeFilePath, showSurface })
  return controller
}
