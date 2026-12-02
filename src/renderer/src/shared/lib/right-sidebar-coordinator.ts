import { create } from 'zustand'

export const DIFF_RIGHT_SIDEBAR_REQUEST = 'diff'
export const SESSION_TREE_RIGHT_SIDEBAR_REQUEST = 'session-tree'
export const HIVE_RIGHT_SIDEBAR_REQUEST = 'hive'

/**
 * An extension panel's request: its extension and side panel ids, like its Right panel surface id.
 * The package path and content hash stay out, so a panel opened by its ids keeps its claim, its
 * mount and the focus when they arrive later (#547).
 */
export function extensionRightSidebarRequest(extensionId: string, sidePanelId: string) {
  return JSON.stringify(['extension-side-panel', extensionId, sidePanelId])
}

export function workspaceFileRightSidebarRequest(path: string, line: number | null) {
  return JSON.stringify(['file', path, line])
}

interface RouteClaim {
  readonly kind: 'route'
  readonly requestKey: string
  readonly scopeKey?: string | null
}
interface WorkspaceClaim {
  readonly kind: 'workspace'
  readonly ownerKey: string
}
/** The claim a closing action panel gives the right side back to (ADR 0038). */
export type RestorableRightSidebarClaim = RouteClaim | WorkspaceClaim | null

export type RightSidebarClaim =
  | RouteClaim
  | WorkspaceClaim
  /** The guided action panel remembers what it replaced so closing it restores that sidebar. */
  | { readonly kind: 'action-panel'; readonly previous: RestorableRightSidebarClaim }
  | null

/**
 * The route panel a chat route asks for: its request (null when it asks for none) and the
 * Session or draft it belongs to.
 */
export interface RoutePanelRequest {
  readonly requestKey: string | null
  readonly scopeKey: string | null
}

/** The workspace surface an owner asks for, and whether a route claim kept it waiting. */
export interface WorkspacePanelBinding {
  readonly ownerKey: string
  readonly requested: boolean
  readonly blocked: boolean
}

interface RightSidebarClaimState {
  readonly activeClaim: RightSidebarClaim
  /** The route request the chat route committed last; null while no chat route is mounted. */
  readonly routeBinding: RoutePanelRequest | null
  /** The workspace request the Right panel committed last. */
  readonly workspaceBinding: WorkspacePanelBinding | null
}

interface RightSidebarCoordinatorState extends RightSidebarClaimState {
  claimActionPanel: () => void
  releaseActionPanel: () => void
  claimRoute: (requestKey: string, scopeKey?: string | null) => void
  claimWorkspace: (ownerKey: string) => void
  releaseRoute: (requestKey?: string, scopeKey?: string | null) => void
  releaseWorkspace: (ownerKey: string) => void
  /** Moves the route claim to the route's current request in one update (no claimless state). */
  bindRoute: (request: RoutePanelRequest) => void
  unbindRoute: () => void
  /** Moves the workspace claim to the Right panel's current owner in one update. */
  bindWorkspace: (request: { readonly ownerKey: string; readonly requested: boolean }) => void
  unbindWorkspace: () => void
}

function isRouteClaim(
  claim: RestorableRightSidebarClaim,
  requestKey?: string,
  scopeKey?: string | null,
) {
  if (claim?.kind !== 'route') return false
  if (requestKey !== undefined && claim.requestKey !== requestKey) return false
  return scopeKey === undefined || claim.scopeKey === scopeKey
}

function claimedRoute(claim: RightSidebarClaim, requestKey: string, scopeKey?: string | null) {
  if (requestKey.length === 0) return claim
  if (claim?.kind === 'route' && claim.requestKey === requestKey && claim.scopeKey === scopeKey) {
    return claim
  }
  const next: RightSidebarClaim = {
    kind: 'route',
    requestKey,
    ...(scopeKey === undefined ? {} : { scopeKey }),
  }
  return next
}

function releasedRoute(claim: RightSidebarClaim, requestKey?: string, scopeKey?: string | null) {
  // A sidebar closed while the action panel covers it must not be restored later.
  if (claim?.kind === 'action-panel') {
    if (!isRouteClaim(claim.previous, requestKey, scopeKey)) return claim
    const next: RightSidebarClaim = { kind: 'action-panel', previous: null }
    return next
  }
  return isRouteClaim(claim, requestKey, scopeKey) ? null : claim
}

function claimedWorkspace(claim: RightSidebarClaim, ownerKey: string) {
  if (ownerKey.length === 0) return claim
  if (claim?.kind === 'workspace' && claim.ownerKey === ownerKey) return claim
  const next: RightSidebarClaim = { kind: 'workspace', ownerKey }
  return next
}

function releasedWorkspace(claim: RightSidebarClaim, ownerKey: string) {
  if (claim?.kind === 'action-panel') {
    const previous = claim.previous
    if (previous?.kind !== 'workspace' || previous.ownerKey !== ownerKey) return claim
    const next: RightSidebarClaim = { kind: 'action-panel', previous: null }
    return next
  }
  return claim?.kind === 'workspace' && claim.ownerKey === ownerKey ? null : claim
}

function claimableRouteRequest(request: RoutePanelRequest) {
  return (
    request.requestKey !== null &&
    request.requestKey.length > 0 &&
    (request.scopeKey === null || request.scopeKey.length > 0)
  )
}

function sameRouteRequest(left: RoutePanelRequest | null, right: RoutePanelRequest) {
  return left?.requestKey === right.requestKey && left.scopeKey === right.scopeKey
}

/** The claim once `request` replaces the committed route request: its claim moves with it. */
function boundRouteClaim(state: RightSidebarClaimState, request: RoutePanelRequest) {
  if (sameRouteRequest(state.routeBinding, request)) return state.activeClaim
  const previous = state.routeBinding
  const released =
    previous !== null && previous.requestKey !== null
      ? releasedRoute(state.activeClaim, previous.requestKey, previous.scopeKey)
      : state.activeClaim
  return claimableRouteRequest(request) && request.requestKey !== null
    ? claimedRoute(released, request.requestKey, request.scopeKey)
    : released
}

/**
 * The claim as it stands once the chat route has bound `request`, computed during render so a
 * Session switch or a new panel request changes what the right side shows in the same commit.
 * The store catches up in the route's effect through `bindRoute`, which applies the same rule.
 */
export function effectiveRightSidebarClaim(
  state: RightSidebarClaimState,
  request: RoutePanelRequest | null,
) {
  return request === null ? state.activeClaim : boundRouteClaim(state, request)
}

/** Whether the chat route's panel holds the right side for `request` (see effectiveRightSidebarClaim). */
export function routePanelShown(state: RightSidebarClaimState, request: RoutePanelRequest) {
  if (!claimableRouteRequest(request)) return false
  const claim = effectiveRightSidebarClaim(state, request)
  return (
    claim?.kind === 'route' &&
    claim.requestKey === request.requestKey &&
    (claim.scopeKey === request.scopeKey || claim.scopeKey === undefined)
  )
}

function workspaceBindingChanged(
  binding: WorkspacePanelBinding | null,
  request: { readonly ownerKey: string; readonly requested: boolean },
  claim: RightSidebarClaim,
) {
  if (binding === null) return true
  if (binding.ownerKey !== request.ownerKey || binding.requested !== request.requested) return true
  // A request a route claim kept waiting gets the side once that claim is gone.
  return binding.blocked && claim?.kind !== 'route'
}

/** The claim once the Right panel binds its owner's request, after the route's binding. */
function boundWorkspaceClaim(
  claim: RightSidebarClaim,
  binding: WorkspacePanelBinding | null,
  request: { readonly ownerKey: string; readonly requested: boolean },
) {
  if (!workspaceBindingChanged(binding, request, claim)) return claim
  // The previous owner's claim moves to this owner; a Session switch never leaves it unclaimed.
  const released =
    binding !== null && (binding.ownerKey !== request.ownerKey || !request.requested)
      ? releasedWorkspace(claim, binding.ownerKey)
      : claim
  if (!request.requested) return releasedWorkspace(released, request.ownerKey)
  return released?.kind === 'route' ? released : claimedWorkspace(released, request.ownerKey)
}

/**
 * The claim once both the chat route and the Right panel have bound their current requests: what
 * the right side shows in this commit (see effectiveRightSidebarClaim).
 */
export function effectiveRightSidebarClaimWithWorkspace(
  state: RightSidebarClaimState,
  route: RoutePanelRequest | null,
  workspace: { readonly ownerKey: string; readonly requested: boolean },
) {
  const routeClaim = effectiveRightSidebarClaim(state, route)
  // No Right panel has bound a workspace request yet, so none is moving.
  if (state.workspaceBinding === null) return routeClaim
  return boundWorkspaceClaim(routeClaim, state.workspaceBinding, workspace)
}

export const useRightSidebarCoordinator = create<RightSidebarCoordinatorState>((set, get) => ({
  activeClaim: null,
  routeBinding: null,
  workspaceBinding: null,

  claimActionPanel() {
    const activeClaim = get().activeClaim
    if (activeClaim?.kind === 'action-panel') return
    set({ activeClaim: { kind: 'action-panel', previous: activeClaim } })
  },

  releaseActionPanel() {
    const activeClaim = get().activeClaim
    if (activeClaim?.kind !== 'action-panel') return
    set({ activeClaim: activeClaim.previous })
  },

  claimRoute(requestKey, scopeKey) {
    const activeClaim = get().activeClaim
    const next = claimedRoute(activeClaim, requestKey, scopeKey)
    if (next !== activeClaim) set({ activeClaim: next })
  },

  claimWorkspace(ownerKey) {
    const activeClaim = get().activeClaim
    const next = claimedWorkspace(activeClaim, ownerKey)
    if (next !== activeClaim) set({ activeClaim: next })
  },

  releaseRoute(requestKey, scopeKey) {
    const activeClaim = get().activeClaim
    const next = releasedRoute(activeClaim, requestKey, scopeKey)
    if (next !== activeClaim) set({ activeClaim: next })
  },

  releaseWorkspace(ownerKey) {
    const activeClaim = get().activeClaim
    const next = releasedWorkspace(activeClaim, ownerKey)
    if (next !== activeClaim) set({ activeClaim: next })
  },

  bindRoute(request) {
    const state = get()
    if (sameRouteRequest(state.routeBinding, request)) return
    set({ activeClaim: boundRouteClaim(state, request), routeBinding: request })
  },

  unbindRoute() {
    const { activeClaim, routeBinding } = get()
    if (routeBinding === null) return
    set({
      activeClaim:
        routeBinding.requestKey === null
          ? activeClaim
          : releasedRoute(activeClaim, routeBinding.requestKey, routeBinding.scopeKey),
      routeBinding: null,
    })
  },

  bindWorkspace(request) {
    const { activeClaim, workspaceBinding } = get()
    if (!workspaceBindingChanged(workspaceBinding, request, activeClaim)) return
    const next = boundWorkspaceClaim(activeClaim, workspaceBinding, request)
    set({
      activeClaim: next,
      workspaceBinding: {
        ...request,
        blocked: request.requested && next?.kind === 'route',
      },
    })
  },

  unbindWorkspace() {
    const { activeClaim, workspaceBinding } = get()
    if (workspaceBinding === null) return
    set({
      activeClaim: releasedWorkspace(activeClaim, workspaceBinding.ownerKey),
      workspaceBinding: null,
    })
  },
}))
