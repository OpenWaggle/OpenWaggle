import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  boxOutsideWindow,
  type FakePanelLayout,
  installFakePanelLayout,
  setWindowSize,
} from '@/test-utils/fake-panel-layout'
import { PANEL_EDGE_INSET_PX } from '@/shared/lib/panel-fit'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'

/** A ResizeObserver a test drives: `resize(element)` reports a new size to whoever observes it. */
const observers: { readonly callback: () => void; readonly watched: Set<Element> }[] = []
class FakeResizeObserver {
  private readonly entry: { readonly callback: () => void; readonly watched: Set<Element> }
  constructor(callback: () => void) {
    this.entry = { callback, watched: new Set() }
    observers.push(this.entry)
  }
  observe(element: Element) {
    this.entry.watched.add(element)
  }
  disconnect() {
    this.entry.watched.clear()
  }
}
function resize(element: Element) {
  for (const { callback, watched } of observers) if (watched.has(element)) callback()
}

function Toolbar({ open }: { readonly open: boolean }) {
  return (
    <div data-testid="toolbar">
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
    </div>
  )
}

let layout: FakePanelLayout
beforeEach(() => {
  observers.length = 0
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  layout = installFakePanelLayout()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  setWindowSize(1024, 768)
})

// As the app ordered it: opened in a 420px pop-out with touch, the window grew to 560px. Its
// `resize` came first, the trigger still where the wrapped toolbar had it (x 348), so the menu
// fitted where it was. The toolbar then took one row, the trigger moved to x 409 without changing
// size, and the menu ended at x 569 in the 560px window.
it('fits an open menu again when the toolbar around its trigger is laid out again', () => {
  setWindowSize(420, 600)
  const { rerender } = render(<Toolbar open={false} />)
  const trigger = screen.getByRole('button', { name: 'Thinking level' })
  layout.place(trigger, { left: 357, top: 498, width: 26, height: 26 })
  rerender(<Toolbar open />)
  const menu = screen.getByRole('menu')

  layout.place(trigger, { left: 348, top: 644, width: 26, height: 26 })
  setWindowSize(560, 700)
  layout.place(trigger, { left: 409, top: 644, width: 26, height: 26 })
  resize(screen.getByTestId('toolbar'))

  expect(boxOutsideWindow(menu)).toBeNull()
  // As clear of the edge as every menu: PANEL_EDGE_INSET_PX.
  expect(menu.getBoundingClientRect().right).toBeLessThanOrEqual(560 - PANEL_EDGE_INSET_PX)
})
