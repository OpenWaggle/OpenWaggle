import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { usePanelAutoFocusAllowed } from '../right-sidebar-auto-focus'

interface SidebarProps {
  readonly scope: string
  readonly panel: string | null
}

const SESSION_A_DIFF: SidebarProps = { scope: 'session-a', panel: 'diff' }

describe('usePanelAutoFocusAllowed', () => {
  it('lets only a panel picked within the same Session take focus', () => {
    const { result, rerender } = renderHook(
      ({ scope, panel }: SidebarProps) => usePanelAutoFocusAllowed(scope, panel),
      { initialProps: SESSION_A_DIFF },
    )
    // The panel that arrives with the Session, at launch or on a switch, leaves focus alone.
    expect(result.current).toBe(false)
    rerender({ scope: 'session-b', panel: 'session-tree' })
    expect(result.current).toBe(false)

    rerender({ scope: 'session-b', panel: null })
    rerender({ scope: 'session-b', panel: 'session-tree' })
    expect(result.current).toBe(true)

    rerender({ scope: 'session-a', panel: 'session-tree' })
    expect(result.current).toBe(false)
  })
})
