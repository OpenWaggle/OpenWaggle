import { detectPlatform } from '@tanstack/react-hotkeys'
import { act, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Button } from '@/shared/ui/Button'
import { useUIStore } from '@/shell/ui-store'
import { useSidebarFilterStore } from '../../state/sidebar-filter-store'
import { usePinnedSessionShortcuts } from '../usePinnedSessionShortcuts'
import { useSidebarSearchShortcut } from '../useSidebarSearchShortcut'

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  setActiveSession: vi.fn(),
}))

vi.mock('@tanstack/react-router', () => ({
  useLocation: () => ({ pathname: '/' }),
  useNavigate: () => mocks.navigate,
}))

vi.mock('@/features/sessions/hooks', () => ({
  useSessions: () => ({
    sessions: [{ id: 'session-1', title: 'First', updatedAt: 1 }],
  }),
}))

vi.mock('@/features/sidebar/state/pinned-sessions-store', () => ({
  usePinnedSessionsStore: (select: (state: object) => unknown) =>
    select({
      pins: [{ sessionId: 'session-1', pinnedAt: 1, sortKey: 'a' }],
      sortMode: 'manual',
    }),
}))

vi.mock('@/features/chat/state', () => ({
  useChatStore: { getState: () => ({ setActiveSession: mocks.setActiveSession }) },
}))

function Shortcuts({ children }: { readonly children?: React.ReactNode }) {
  useSidebarSearchShortcut()
  usePinnedSessionShortcuts()
  return <>{children}</>
}

function pressMod(target: HTMLElement, key: string) {
  const mac = detectPlatform() === 'mac'
  const event = new KeyboardEvent('keydown', {
    key,
    code: /^\d$/.test(key) ? `Digit${key}` : `Key${key.toUpperCase()}`,
    metaKey: mac,
    ctrlKey: !mac,
    bubbles: true,
    cancelable: true,
  })
  act(() => {
    target.focus()
    target.dispatchEvent(event)
  })
  return event
}

/*
 * Mod+F and Mod+1..9 fire wherever focus is, text fields included, and take the key from the
 * browser. Their options are spelled out, so these pin them against library default changes
 * (ignoreInputs became 'auto' in 0.13) and the ARIA widget and dialog rules (0.13, 0.31).
 */
describe('sidebar hotkeys', () => {
  afterEach(() => {
    mocks.navigate.mockReset()
    mocks.setActiveSession.mockReset()
  })

  const places = [
    ['a text field', <input key="t" aria-label="Focused control" />],
    [
      'a text field in a role="dialog" element',
      <div key="d" role="dialog" aria-label="Rename dialog">
        <input aria-label="Focused control" />
      </div>,
    ],
    [
      'a menu item in a role="menu" element',
      <div key="m" role="menu" aria-label="Session menu">
        <Button variant="unstyled" type="button" role="menuitem" aria-label="Focused control">
          Item
        </Button>
      </div>,
    ],
    [
      'a row in a role="tree" element',
      <div key="r" role="tree" aria-label="Session tree">
        <Button
          variant="unstyled"
          type="button"
          role="treeitem"
          aria-selected="false"
          aria-label="Focused control"
        >
          Row
        </Button>
      </div>,
    ],
  ] as const

  it.each(places)('Mod+F focuses the filter from %s', async (_name, place) => {
    const before = useSidebarFilterStore.getState().focusRequest
    useUIStore.setState({ sidebarOpen: true })
    const view = render(<Shortcuts>{place}</Shortcuts>)
    // useHotkey registers in a passive effect.
    await act(async () => {})

    const event = pressMod(view.getByLabelText('Focused control'), 'f')

    expect(useSidebarFilterStore.getState().focusRequest).toBe(before + 1)
    expect(event.defaultPrevented).toBe(true)
    view.unmount()
  })

  it.each(places)('Mod+1 opens the first Pinned session from %s', async (_name, place) => {
    const view = render(<Shortcuts>{place}</Shortcuts>)
    await act(async () => {})

    const event = pressMod(view.getByLabelText('Focused control'), '1')

    expect(mocks.setActiveSession).toHaveBeenCalledWith('session-1')
    expect(mocks.navigate).toHaveBeenCalledWith({
      to: '/sessions/$sessionId',
      params: { sessionId: 'session-1' },
    })
    expect(event.defaultPrevented).toBe(true)
    view.unmount()
  })
})
