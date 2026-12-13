import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  boxOutsideWindow,
  type FakePanelLayout,
  installFakePanelLayout,
  setWindowSize,
} from '@/test-utils/fake-panel-layout'
import { Button } from '../Button'
import { Popover } from '../Popover'

function ThinkingMenu({ open }: { readonly open: boolean }) {
  return (
    <Popover
      open={open}
      placement="top-start"
      role="menu"
      onOpenChange={() => {}}
      trigger={<Button variant="unstyled">Thinking level</Button>}
    >
      <Button variant="unstyled" role="menuitemradio" aria-checked>
        Off
      </Button>
    </Popover>
  )
}

describe('Popover inside the window (docs/specs/session-pop-out.md, content at 420px)', () => {
  let layout: FakePanelLayout
  beforeEach(() => {
    layout = installFakePanelLayout()
  })
  afterEach(() => {
    vi.restoreAllMocks()
    setWindowSize(1024, 768)
  })

  /** Renders the trigger closed, gives it its box, then opens the menu. */
  function openWithTriggerAt(left: number, top: number) {
    const { rerender } = render(<ThinkingMenu open={false} />)
    const trigger = screen.getByRole('button', { name: 'Thinking level' })
    layout.place(trigger, { left, top, width: 26, height: 26 })
    rerender(<ThinkingMenu open />)
    return screen.getByRole('menu')
  }

  it('opens a menu near a 420px window’s right edge leftward, inside the window', () => {
    setWindowSize(420, 400)
    const menu = openWithTriggerAt(330, 352)
    expect(boxOutsideWindow(menu)).toBeNull()
    // Lined up with the trigger's right edge, still above it.
    expect(menu.getBoundingClientRect()).toMatchObject({ right: 356, bottom: 348 })
  })

  it('leaves a menu with room where its classes put it', () => {
    setWindowSize(1200, 800)
    const menu = openWithTriggerAt(330, 752)
    expect(boxOutsideWindow(menu)).toBeNull()
    expect(menu.style.left).toBe('')
    expect(menu.style.top).toBe('')
    expect(menu.style.maxHeight).toBe('')
  })

  it('scrolls a menu taller than the room inside itself in a 400px-high window', () => {
    setWindowSize(420, 400)
    layout.sizePanels(() => true, { width: 220, height: 520 })
    const menu = openWithTriggerAt(20, 352)
    expect(boxOutsideWindow(menu)).toBeNull()
    expect(menu.style.overflowY).toBe('auto')
    expect(menu.style.maxHeight).toBe(`${String(352 - 4 - 8)}px`)
  })
})
