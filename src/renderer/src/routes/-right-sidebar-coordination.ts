import { match } from '@diegogbrisa/ts-match'
import { useEffect } from 'react'
import {
  DIFF_RIGHT_SIDEBAR_REQUEST,
  extensionRightSidebarRequest,
  HIVE_RIGHT_SIDEBAR_REQUEST,
  routePanelShown,
  SESSION_TREE_RIGHT_SIDEBAR_REQUEST,
  useRightSidebarCoordinator,
  workspaceFileRightSidebarRequest,
} from '@/shared/lib/right-sidebar-coordinator'
import type { RightSidebarPanel } from '@/shell'

interface ExtensionPanelIdentity {
  readonly extensionId: string
  readonly sidePanelId: string
}

interface WorkspaceFileIdentity {
  readonly path: string
  readonly line?: number | null
}

function coordinateRoutePanel(open: boolean, requestKey: string | null) {
  const coordinator = useRightSidebarCoordinator.getState()
  if (!open) {
    coordinator.releaseRoute()
    return
  }
  if (requestKey !== null) coordinator.claimRoute(requestKey)
}

export function coordinateDiffPanel(open: boolean) {
  coordinateRoutePanel(open, DIFF_RIGHT_SIDEBAR_REQUEST)
}

export function coordinateSessionTreePanel(open: boolean) {
  coordinateRoutePanel(open, SESSION_TREE_RIGHT_SIDEBAR_REQUEST)
}

export function coordinateHivePanel(open: boolean) {
  coordinateRoutePanel(open, HIVE_RIGHT_SIDEBAR_REQUEST)
}

export function coordinateResourcesPanel(open: boolean) {
  coordinateRoutePanel(open, 'resources')
}

export function coordinateChangeRequestPanel(open: boolean) {
  coordinateRoutePanel(open, 'change-request')
}

export function coordinateExtensionPanel(open: boolean, target: ExtensionPanelIdentity) {
  coordinateRoutePanel(open, extensionRightSidebarRequest(target.extensionId, target.sidePanelId))
}

export function coordinateWorkspaceFilePanel(open: boolean, target?: WorkspaceFileIdentity) {
  coordinateRoutePanel(
    open,
    target ? workspaceFileRightSidebarRequest(target.path, target.line ?? null) : null,
  )
}

export function routePanelRequestKey(
  panel: RightSidebarPanel,
  workspaceFile: { readonly path: string; readonly line: number | null } | null,
) {
  return match(panel)
    .with('diff', () => DIFF_RIGHT_SIDEBAR_REQUEST)
    .with('session-tree', () => SESSION_TREE_RIGHT_SIDEBAR_REQUEST)
    .with('hive', () => HIVE_RIGHT_SIDEBAR_REQUEST)
    .with('resources', () => 'resources')
    .with('change-request', () => 'change-request')
    .with('file', () =>
      workspaceFile
        ? workspaceFileRightSidebarRequest(workspaceFile.path, workspaceFile.line)
        : null,
    )
    .with({ kind: 'extension-side-panel' }, (target) =>
      extensionRightSidebarRequest(target.extensionId, target.sidePanelId),
    )
    .exhaustive()
}

/** The chat route surface's state: which panels its search asks for. */
interface ChatRightSidebarRequest {
  readonly changeRequestUrl?: string | null
  readonly diffOpen: boolean
  readonly extensionSidePanel: unknown
  readonly resourcesTarget: unknown
  readonly sessionTreeOpen: boolean
  readonly hiveOpen: boolean
  readonly workspaceFile: { readonly path: string; readonly line: number | null } | null
}

function chatRightSidebarRequested(state: ChatRightSidebarRequest) {
  return (
    (state.changeRequestUrl !== null && state.changeRequestUrl !== undefined) ||
    state.diffOpen ||
    state.resourcesTarget !== null ||
    state.sessionTreeOpen ||
    state.hiveOpen ||
    state.extensionSidePanel !== null ||
    state.workspaceFile !== null
  )
}

/**
 * The request the chat route surface claims for `state`, showing `panel`, or null when its search
 * asks for no panel. It must equal `routePanelRequestFromSearch` for the same search, which
 * `RightSidebarClaimProvider` derives; `-route-panel-request-agreement.unit.test.ts` pins that.
 */
export function chatRoutePanelRequestKey(state: ChatRightSidebarRequest, panel: RightSidebarPanel) {
  return chatRightSidebarRequested(state) ? routePanelRequestKey(panel, state.workspaceFile) : null
}

/**
 * Whether the route's panel holds the right side, decided during render: a Session switch or a new
 * panel request moves the claim in the same commit, so the panel never closes for a frame between
 * the old Session's claim and the new one's. The effect then moves the stored claim in one update.
 */
export function useRoutePanelClaim(requestKey: string | null, scopeKey: string | null) {
  const activeClaim = useRightSidebarCoordinator((state) => state.activeClaim)
  const shown = useRightSidebarCoordinator((state) =>
    routePanelShown(state, { requestKey, scopeKey }),
  )

  useEffect(() => {
    useRightSidebarCoordinator.getState().bindRoute({ requestKey, scopeKey })
  }, [requestKey, scopeKey])
  useEffect(() => () => useRightSidebarCoordinator.getState().unbindRoute(), [])

  // Commands can reclaim an already-requested route panel from a workspace
  // panel. Bind that transient claim to this route without stealing other claims.
  useEffect(() => {
    if (
      requestKey !== null &&
      activeClaim?.kind === 'route' &&
      activeClaim.requestKey === requestKey &&
      activeClaim.scopeKey === undefined
    ) {
      useRightSidebarCoordinator.getState().claimRoute(requestKey, scopeKey)
    }
  }, [activeClaim, requestKey, scopeKey])

  return shown
}
