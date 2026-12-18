import { act, renderHook } from '@testing-library/react'
import { ChessQueen, LayoutGrid } from 'lucide-react'
import { beforeEach, expect, it, vi } from 'vitest'
import { useHiveRunningOnlyFor } from '@/features/hive-panel/state'
import type { RightPanelSurfaceId } from '@/shared/lib/right-panel-surfaces'
import { useRightSidebarCoordinator } from '@/shared/lib/right-sidebar-coordinator'
import type { RightPanelModel, RightPanelSurfaceEntry } from '../useRightPanelModel'

const route = vi.hoisted(() => ({ isChatRoute: true, open: vi.fn(), close: vi.fn() }))

vi.mock('@tanstack/react-router', () => ({
  useRouterState: ({ select }: { select: (state: unknown) => unknown }) =>
    select({ location: { pathname: '/sessions/queen', search: {} } }),
}))
vi.mock('../useRightPanelRouteNavigation', () => ({
  useRightPanelRouteNavigation: () => route,
}))

import { useRightPanelController } from '../useRightPanelController'

/*
 * Issue 639: only the header's `n Workers running` filters the Hive panel. The rail, the Session
 * Summary and the command palette reach it through showSurface and show the whole Hive.
 */

function entry(id: RightPanelSurfaceId, icon: typeof LayoutGrid) {
  return {
    id,
    title: id,
    description: id,
    glyph: { kind: 'lucide', icon },
    group: null,
    shortcutLabel: null,
    disabledReason: null,
    needsLabel: null,
    extension: null,
    pinned: true,
    isNew: false,
    running: false,
    attention: false,
  } satisfies RightPanelSurfaceEntry
}

const surfaces = [entry('all-panels', LayoutGrid), entry('hive', ChessQueen)]
const model: RightPanelModel = {
  ownerKey: 'queen',
  sessionKey: 'queen',
  projectPath: '/repo',
  chatFolder: null,
  chat: false,
  shown: { open: false, shown: null, highlight: null, kind: null },
  surfaces,
  railSurfaces: surfaces.slice(1),
  knownRailIds: ['hive'],
  listedRailIds: ['hive'],
  extensionPanels: [],
  extensionRegistryLoaded: true,
  extensionRegistrySettled: true,
}

beforeEach(() => {
  route.open.mockClear()
  useRightSidebarCoordinator.setState({ activeClaim: null })
})

it('lists only the open Session’s Running Workers from that link, the whole Hive otherwise', () => {
  const { result } = renderHook(() => ({
    controller: useRightPanelController(model, '/repo'),
    runningOnlyFor: useHiveRunningOnlyFor(),
  }))

  act(() => result.current.controller.showRunningWorkers())
  expect(route.open).toHaveBeenCalledExactlyOnceWith({ panel: 'hive' }, 'hive')
  expect(result.current.runningOnlyFor).toBe('queen')

  act(() => result.current.controller.toggleSurface('hive'))
  expect(route.open).toHaveBeenCalledTimes(2)
  expect(result.current.runningOnlyFor).toBeNull()
})

it('sets no filter when the Hive panel is unavailable, so no later way in opens it filtered', () => {
  const disabled = { ...entry('hive', ChessQueen), disabledReason: 'No Hive here' }
  const unavailable: RightPanelModel = {
    ...model,
    surfaces: [entry('all-panels', LayoutGrid), disabled],
  }
  const { result } = renderHook(() => ({
    controller: useRightPanelController(unavailable, '/repo'),
    runningOnlyFor: useHiveRunningOnlyFor(),
  }))

  act(() => result.current.controller.showRunningWorkers())
  expect(route.open).not.toHaveBeenCalled()
  expect(result.current.runningOnlyFor).toBeNull()
})
