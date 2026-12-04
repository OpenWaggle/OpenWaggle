import { useMatches } from '@tanstack/react-router'
import { createContext, type ReactNode, use } from 'react'
import { useChat } from '@/features/chat/hooks'
import { useOpenProjectPath } from '@/features/sessions/hooks'
import { terminalOwnerContext } from '@/features/terminal'
import {
  effectiveRightSidebarClaimWithWorkspace,
  type RightSidebarClaim,
  type RoutePanelRequest,
  useRightSidebarCoordinator,
} from '@/shared/lib/right-sidebar-coordinator'
import { routePanelRequestFromSearch, routePanelScopeKey } from '@/shared/lib/route-panel-request'
import { useWorkspacePanelRequest } from './workspace-panel-request'

const SESSION_ROUTE_ID = '/sessions/$sessionId'
const NEW_SESSION_ROUTE_ID = '/_chat/'

/** The derived claim; undefined outside the provider, where the stored claim stands in. */
const RightSidebarClaimContext = createContext<RightSidebarClaim | undefined>(undefined)
/** Changes whenever the routed Session or the chat's active Session changes. */
const SessionScopeKeyContext = createContext<string | null>(null)

/**
 * The chat route's committed panel request, read from the router's committed matches (the state the
 * route view renders from, not the pending location), or null off chat routes.
 */
function useRoutePanelRequest(draftOwnerKey: string) {
  const sessionId = useMatches({
    select: (matches) => {
      const leaf = matches.at(-1)
      const id: unknown = leaf?.routeId === SESSION_ROUTE_ID ? leaf.params.sessionId : undefined
      return typeof id === 'string' ? id : null
    },
  })
  const onChatRoute = useMatches({
    select: (matches) => {
      const routeId = matches.at(-1)?.routeId
      return routeId === SESSION_ROUTE_ID || routeId === NEW_SESSION_ROUTE_ID
    },
  })
  const requestKey = useMatches({
    select: (matches) => {
      const leaf = matches.at(-1)
      if (leaf?.routeId !== SESSION_ROUTE_ID && leaf?.routeId !== NEW_SESSION_ROUTE_ID) {
        return null
      }
      const id: unknown = leaf.routeId === SESSION_ROUTE_ID ? leaf.params.sessionId : null
      return routePanelRequestFromSearch(leaf.search, typeof id === 'string' ? id : null)
    },
  })
  if (!onChatRoute) return null
  const request: RoutePanelRequest = {
    requestKey,
    scopeKey: routePanelScopeKey(sessionId, draftOwnerKey),
  }
  return request
}

/**
 * Derives what the right side shows in this commit (ADR 0043) for everything below it: the
 * coordinator's claim once the chat route and the Right panel have bound their current requests.
 * A Session switch moves the stored claim in the route's and the panel's effects; reading the
 * derived claim keeps the route panel, the workspace panel, the Panel rail and the header on the
 * new Session's answer in the switch's own commit instead of the old Session's for one commit.
 */
export function RightSidebarClaimProvider({ children }: { readonly children: ReactNode }) {
  const { activeSession } = useChat()
  const projectPath = useOpenProjectPath()
  const ownerKey = terminalOwnerContext(activeSession, projectPath).ownerKey
  const route = useRoutePanelRequest(terminalOwnerContext(null, projectPath).ownerKey)
  const { requestedSurface } = useWorkspacePanelRequest(ownerKey)
  const activeClaim = useRightSidebarCoordinator((state) => state.activeClaim)
  const routeBinding = useRightSidebarCoordinator((state) => state.routeBinding)
  const workspaceBinding = useRightSidebarCoordinator((state) => state.workspaceBinding)
  // The stored claim comes back unchanged once the bindings match, so consumers see a stable value.
  const claim = effectiveRightSidebarClaimWithWorkspace(
    { activeClaim, routeBinding, workspaceBinding },
    route,
    { ownerKey, requested: requestedSurface !== null },
  )
  return (
    <SessionScopeKeyContext value={`${route?.scopeKey ?? ''}\n${ownerKey}`}>
      <RightSidebarClaimContext value={claim}>{children}</RightSidebarClaimContext>
    </SessionScopeKeyContext>
  )
}

/**
 * What the right side shows in this commit (see RightSidebarClaimProvider); outside the provider,
 * the stored claim.
 */
export function useRightSidebarClaim() {
  const derived = use(RightSidebarClaimContext)
  const sessionScopeKey = use(SessionScopeKeyContext)
  const storedClaim = useRightSidebarCoordinator((state) => state.activeClaim)
  return { claim: derived === undefined ? storedClaim : derived, sessionScopeKey }
}
