import {
  DIFF_RIGHT_SIDEBAR_REQUEST,
  extensionRightSidebarRequest,
  HIVE_RIGHT_SIDEBAR_REQUEST,
  SESSION_TREE_RIGHT_SIDEBAR_REQUEST,
  workspaceFileRightSidebarRequest,
} from './right-sidebar-coordinator'

/** The `panel` search value of an extension side panel. */
export const EXTENSION_SIDE_PANEL_ROUTE_PANEL = 'extension-side-panel'

/** The route search fields that decide the chat route's panel request. */
export interface RoutePanelSearch {
  readonly panel?: unknown
  readonly diff?: unknown
  readonly filePath?: unknown
  readonly fileLine?: unknown
  readonly changeRequestUrl?: unknown
  readonly changeRequestSessionId?: unknown
  readonly sidePanelExtensionId?: unknown
  readonly sidePanelId?: unknown
  readonly sidePanelPackagePath?: unknown
  readonly sidePanelContentHash?: unknown
}

function optionalString(value: unknown) {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/** Panels whose request is the panel itself, needing no other search field. */
const FIXED_PANEL_REQUESTS: ReadonlyMap<unknown, string> = new Map([
  ['resources', 'resources'],
  ['session-tree', SESSION_TREE_RIGHT_SIDEBAR_REQUEST],
  ['hive', HIVE_RIGHT_SIDEBAR_REQUEST],
  ['diff', DIFF_RIGHT_SIDEBAR_REQUEST],
])

function changeRequestFromSearch(search: RoutePanelSearch, sessionId: string | null) {
  const url = optionalString(search.changeRequestUrl)
  const owner = optionalString(search.changeRequestSessionId)
  return url !== undefined && owner !== undefined && owner === sessionId ? 'change-request' : null
}

function extensionRequestFromSearch(search: RoutePanelSearch) {
  const extensionId = optionalString(search.sidePanelExtensionId)
  const sidePanelId = optionalString(search.sidePanelId)
  if (extensionId === undefined || sidePanelId === undefined) return null
  return extensionRightSidebarRequest(extensionId, sidePanelId)
}

/**
 * The coordinator request the chat route makes for `search`, the same key the route surface claims
 * (`chatRoutePanelRequestKey` in routes, pinned by `-route-panel-request-agreement.unit.test.ts`):
 * null when the route asks for no panel.
 */
export function routePanelRequestFromSearch(search: RoutePanelSearch, sessionId: string | null) {
  const panel = search.panel
  if (panel === 'change-request') return changeRequestFromSearch(search, sessionId)
  if (panel === EXTENSION_SIDE_PANEL_ROUTE_PANEL) return extensionRequestFromSearch(search)
  if (panel === 'file') {
    const line = typeof search.fileLine === 'number' ? search.fileLine : null
    return workspaceFileRightSidebarRequest(optionalString(search.filePath) ?? '', line)
  }
  const fixed = FIXED_PANEL_REQUESTS.get(panel)
  if (fixed !== undefined) return fixed
  return panel === undefined && search.diff === 1 ? DIFF_RIGHT_SIDEBAR_REQUEST : null
}

/**
 * The Session or draft a chat route's panel belongs to: the routed Session, or with none the
 * opened project's draft owner (`terminalOwnerContext(null, projectPath).ownerKey`, empty with no
 * project). `RightSidebarClaimProvider` and the chat route surface both derive it here, so their
 * claims name the same scope.
 */
export function routePanelScopeKey(sessionId: string | null, draftOwnerKey: string) {
  if (sessionId !== null) return sessionId
  return draftOwnerKey.length > 0 ? draftOwnerKey : null
}

/** The Session a chat pathname names, or null for the new-Session route. */
export function chatRouteSessionId(pathname: string) {
  const [, segment, sessionId] = pathname.split('/')
  return segment === 'sessions' && sessionId ? sessionId : null
}
