import { beforeEach, describe, expect, it } from 'vitest'
import {
  DIFF_RIGHT_SIDEBAR_REQUEST,
  effectiveRightSidebarClaimWithWorkspace,
  HIVE_RIGHT_SIDEBAR_REQUEST,
  routePanelShown,
  SESSION_TREE_RIGHT_SIDEBAR_REQUEST,
  useRightSidebarCoordinator,
} from '../right-sidebar-coordinator'

describe('right sidebar coordinator', () => {
  beforeEach(() => {
    useRightSidebarCoordinator.setState({
      activeClaim: null,
      routeBinding: null,
      workspaceBinding: null,
    })
  })

  it('shows the next Session route panel in the render that switches to it', () => {
    const coordinator = useRightSidebarCoordinator.getState()
    coordinator.bindRoute({ requestKey: HIVE_RIGHT_SIDEBAR_REQUEST, scopeKey: 'session-a' })
    const next = { requestKey: HIVE_RIGHT_SIDEBAR_REQUEST, scopeKey: 'session-b' }

    // Before the route's effect moves the stored claim, the new Session's panel already shows.
    expect(routePanelShown(useRightSidebarCoordinator.getState(), next)).toBe(true)
    coordinator.bindRoute(next)
    expect(useRightSidebarCoordinator.getState().activeClaim).toEqual({
      kind: 'route',
      requestKey: HIVE_RIGHT_SIDEBAR_REQUEST,
      scopeKey: 'session-b',
    })
  })

  it('moves a workspace panel to the next Session owner without a claimless render', () => {
    const coordinator = useRightSidebarCoordinator.getState()
    coordinator.bindRoute({ requestKey: null, scopeKey: 'session-a' })
    coordinator.bindWorkspace({ ownerKey: 'session-a', requested: true })
    const state = useRightSidebarCoordinator.getState()

    expect(
      effectiveRightSidebarClaimWithWorkspace(
        state,
        { requestKey: null, scopeKey: 'session-b' },
        { ownerKey: 'session-b', requested: true },
      ),
    ).toEqual({ kind: 'workspace', ownerKey: 'session-b' })
  })

  it('lets a route panel of the next Session win over the previous workspace owner', () => {
    const coordinator = useRightSidebarCoordinator.getState()
    coordinator.bindRoute({ requestKey: null, scopeKey: 'session-a' })
    coordinator.bindWorkspace({ ownerKey: 'session-a', requested: true })

    expect(
      effectiveRightSidebarClaimWithWorkspace(
        useRightSidebarCoordinator.getState(),
        { requestKey: DIFF_RIGHT_SIDEBAR_REQUEST, scopeKey: 'session-b' },
        { ownerKey: 'session-b', requested: false },
      ),
    ).toEqual({ kind: 'route', requestKey: DIFF_RIGHT_SIDEBAR_REQUEST, scopeKey: 'session-b' })
  })

  it('gives the right side to the most recent explicit claim', () => {
    const coordinator = useRightSidebarCoordinator.getState()

    coordinator.claimRoute(DIFF_RIGHT_SIDEBAR_REQUEST)
    coordinator.claimWorkspace('session-1')
    expect(useRightSidebarCoordinator.getState().activeClaim).toEqual({
      kind: 'workspace',
      ownerKey: 'session-1',
    })

    coordinator.claimRoute(SESSION_TREE_RIGHT_SIDEBAR_REQUEST)
    expect(useRightSidebarCoordinator.getState().activeClaim).toEqual({
      kind: 'route',
      requestKey: SESSION_TREE_RIGHT_SIDEBAR_REQUEST,
    })
  })

  it('ignores cleanup from a route or Session that no longer owns the panel', () => {
    const coordinator = useRightSidebarCoordinator.getState()

    coordinator.claimRoute(DIFF_RIGHT_SIDEBAR_REQUEST)
    coordinator.claimWorkspace('session-1')
    coordinator.releaseRoute(DIFF_RIGHT_SIDEBAR_REQUEST)
    expect(useRightSidebarCoordinator.getState().activeClaim).toEqual({
      kind: 'workspace',
      ownerKey: 'session-1',
    })

    coordinator.claimRoute(SESSION_TREE_RIGHT_SIDEBAR_REQUEST)
    coordinator.releaseWorkspace('session-1')
    coordinator.releaseRoute(DIFF_RIGHT_SIDEBAR_REQUEST)
    expect(useRightSidebarCoordinator.getState().activeClaim).toEqual({
      kind: 'route',
      requestKey: SESSION_TREE_RIGHT_SIDEBAR_REQUEST,
    })
  })

  it('restores the sidebar the action panel replaced when the panel closes', () => {
    const coordinator = useRightSidebarCoordinator.getState()

    coordinator.claimWorkspace('session-1')
    coordinator.claimActionPanel()
    coordinator.claimActionPanel()
    expect(useRightSidebarCoordinator.getState().activeClaim).toEqual({
      kind: 'action-panel',
      previous: { kind: 'workspace', ownerKey: 'session-1' },
    })
    coordinator.releaseActionPanel()
    expect(useRightSidebarCoordinator.getState().activeClaim).toEqual({
      kind: 'workspace',
      ownerKey: 'session-1',
    })
  })

  it('does not restore a sidebar that closed while the action panel covered it', () => {
    const coordinator = useRightSidebarCoordinator.getState()

    coordinator.claimRoute(DIFF_RIGHT_SIDEBAR_REQUEST, 'session-1')
    coordinator.claimActionPanel()
    coordinator.releaseRoute(SESSION_TREE_RIGHT_SIDEBAR_REQUEST)
    expect(useRightSidebarCoordinator.getState().activeClaim).toMatchObject({
      previous: { kind: 'route', requestKey: DIFF_RIGHT_SIDEBAR_REQUEST },
    })
    coordinator.releaseRoute(DIFF_RIGHT_SIDEBAR_REQUEST, 'session-1')
    coordinator.releaseActionPanel()
    expect(useRightSidebarCoordinator.getState().activeClaim).toBeNull()
  })

  it('lets another sidebar take the slot from the action panel without restoring anything', () => {
    const coordinator = useRightSidebarCoordinator.getState()

    coordinator.claimWorkspace('session-1')
    coordinator.claimActionPanel()
    coordinator.claimRoute(DIFF_RIGHT_SIDEBAR_REQUEST)
    coordinator.releaseActionPanel()
    expect(useRightSidebarCoordinator.getState().activeClaim).toEqual({
      kind: 'route',
      requestKey: DIFF_RIGHT_SIDEBAR_REQUEST,
    })
  })
})
