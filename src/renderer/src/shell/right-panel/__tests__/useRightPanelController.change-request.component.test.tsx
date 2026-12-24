import { renderHook } from '@testing-library/react'
import { LayoutGrid } from 'lucide-react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { showChangeRequestInspector } from '@/shared/lib/right-panel-surfaces'
import { useRightSidebarCoordinator } from '@/shared/lib/right-sidebar-coordinator'
import type { RightPanelModel } from '../useRightPanelModel'

const mocks = vi.hoisted(() => {
  const route: {
    isChatRoute: boolean
    sessionId: string | null
    open: ReturnType<typeof vi.fn>
    close: ReturnType<typeof vi.fn>
  } = { isChatRoute: true, sessionId: 'session-1', open: vi.fn(), close: vi.fn() }
  return { route }
})

vi.mock('@tanstack/react-router', () => ({
  useRouterState: ({ select }: { select: (state: unknown) => unknown }) =>
    select({ location: { pathname: '/sessions/session-1', search: {} } }),
}))
vi.mock('../useRightPanelRouteNavigation', () => ({
  useRightPanelRouteNavigation: () => mocks.route,
}))

import { useWorkspacePanelStore } from '../../workspace-panel-store'
import { useRightPanelController } from '../useRightPanelController'

const SESSION = 'session-1'
const URL = 'https://github.com/o/r/pull/7'

function model() {
  const surface = {
    id: 'linked-items',
    title: 'Linked items',
    description: 'Linked items',
    glyph: { kind: 'lucide', icon: LayoutGrid },
    group: 'Session',
    shortcutLabel: null,
    disabledReason: null,
    needsLabel: null,
    extension: null,
    pinned: true,
    isNew: false,
    running: false,
    attention: false,
  } as const
  const result: RightPanelModel = {
    ownerKey: SESSION,
    sessionKey: SESSION,
    projectPath: '/repo',
    chatFolder: null,
    chat: false,
    shown: { open: true, shown: 'linked-items', highlight: 'linked-items', kind: 'workspace' },
    surfaces: [surface],
    railSurfaces: [surface],
    knownRailIds: ['linked-items'],
    listedRailIds: ['linked-items'],
    extensionPanels: [],
    extensionRegistryLoaded: true,
    extensionRegistrySettled: true,
  }
  return result
}

describe('Opening a linked request from Linked items', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.route.sessionId = SESSION
    useRightSidebarCoordinator.setState({ activeClaim: null })
  })

  it('hides the workspace panel and shows the request in the inspector', () => {
    useWorkspacePanelStore.getState().showIndexSurface(SESSION, 'linked-items')
    renderHook(() => useRightPanelController(model(), '/repo'))

    expect(showChangeRequestInspector(URL)).toBe(true)
    expect(useWorkspacePanelStore.getState().groups[SESSION]?.panelOpen).toBe(false)
    expect(mocks.route.open).toHaveBeenCalledWith(
      { panel: 'change-request', changeRequestUrl: URL, changeRequestSessionId: SESSION },
      'change-request',
    )
  })

  it('answers false off a Session route, so the row opens the site instead', () => {
    mocks.route.sessionId = null
    renderHook(() => useRightPanelController(model(), '/repo'))

    expect(showChangeRequestInspector(URL)).toBe(false)
    expect(mocks.route.open).not.toHaveBeenCalled()
  })
})
