import { afterEach, describe, expect, it, vi } from 'vitest'
import { useRightPanelRailStore } from '@/shell/right-panel/right-panel-rail-store'
import { ROUTER_ORIGIN, sessionSwitchRewrite } from '../router-location'

const role = vi.hoisted(() => ({ popOut: false }))
vi.mock('@/shared/lib/window-role', () => ({ isPopOutWindow: () => role.popOut }))

const fromAlpha = sessionSwitchRewrite(() => ({ pathname: '/sessions/alpha', search: {} }))
const toGamma = () => fromAlpha.output({ url: new URL('/sessions/gamma', ROUTER_ORIGIN) }).search

describe('the Session switch rewrite', () => {
  afterEach(() => {
    role.popOut = false
    useRightPanelRailStore.setState({ sessions: {} })
  })

  // A link the pop-out forwards carries only what was asked; the main window adds its own
  // remembered panel.
  it('adds a remembered panel in the main window, and none in a Session pop-out', () => {
    useRightPanelRailStore.setState({
      sessions: {
        gamma: { surface: 'session-tree', open: true, lastFilePath: null, terminal: false },
      },
    })
    expect(toGamma()).toContain('panel=')

    role.popOut = true

    expect(toGamma()).toBe('')
  })
})
