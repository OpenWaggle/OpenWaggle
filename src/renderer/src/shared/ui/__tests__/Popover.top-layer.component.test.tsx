import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Button } from '../Button'
import { Popover } from '../Popover'

describe('Popover outside clipping ancestors', () => {
  afterEach(() => vi.restoreAllMocks())

  it('positions an opted-in popup in the top layer above its trigger near the window bottom', () => {
    let anchor = new DOMRect(700, 700, 100, 32)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.getAttribute('role') === 'menu' ? new DOMRect(0, 0, 288, 200) : anchor
    })
    const onOpenChange = vi.fn()
    const { unmount } = render(
      <div style={{ height: 40, overflow: 'hidden' }}>
        <Popover
          escapeClipping
          open
          placement="bottom-end"
          role="menu"
          onOpenChange={onOpenChange}
          trigger={<Button variant="unstyled">Branches</Button>}
        >
          <Button variant="unstyled" role="menuitem">
            Create branch
          </Button>
        </Popover>
      </div>,
    )

    const menu = screen.getByRole('menu')
    expect(menu).toHaveAttribute('popover', 'manual')
    expect(menu).toHaveStyle({ position: 'fixed', left: '512px', top: '496px' })
    fireEvent.mouseDown(screen.getByRole('menuitem', { name: 'Create branch' }))
    expect(onOpenChange).not.toHaveBeenCalled()
    fireEvent.mouseDown(document.body)
    expect(onOpenChange).toHaveBeenCalledWith(false)

    anchor = new DOMRect(900, 10, 100, 32)
    fireEvent.resize(window)
    expect(menu).toHaveStyle({ left: '712px', top: '46px' })

    unmount()
    anchor = new DOMRect(100, 100, 100, 32)
    fireEvent.resize(window)
    // The menu is detached now, and jsdom 31 computes no style for a detached element, so read
    // the position it was last given.
    expect(menu.style.left).toBe('712px')
    expect(menu.style.top).toBe('46px')
  })

  /*
   * Chromium passes `-webkit-app-region: drag` down to every descendant, top-layer ones included,
   * so a popup opened from the header would be part of the window's drag region and macOS would
   * take each click on it as a window drag: the header's Files popover in a Chat ignored every
   * click. jsdom computes no app region, so the class that sets it is what is checked.
   */
  it.each([
    ['dialog', true],
    ['dialog', false],
    ['menu', true],
    ['listbox', false],
  ] as const)(
    'keeps a %s popup opened in a window drag region clickable (top layer: %s)',
    (role, escapeClipping) => {
      render(
        <div className="drag-region">
          <Popover
            escapeClipping={escapeClipping}
            open
            role={role}
            ariaLabel="Files in this chat"
            onOpenChange={() => undefined}
            trigger={
              <Button variant="unstyled" className="no-drag">
                Files
              </Button>
            }
          >
            <Button variant="unstyled">plan.md</Button>
          </Popover>
        </div>,
      )

      expect(screen.getByRole(role)).toHaveClass('no-drag')
    },
  )

  it('places right-start popovers beside the trigger right edge and flips left when near the viewport edge', () => {
    let anchor = new DOMRect(100, 120, 40, 28)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.getAttribute('role') === 'menu' ? new DOMRect(0, 0, 200, 140) : anchor
    })

    render(
      <Popover
        escapeClipping
        open
        placement="right-start"
        role="menu"
        onOpenChange={() => undefined}
        trigger={<Button variant="unstyled">Display</Button>}
      >
        <Button variant="unstyled" role="menuitem">
          Compact
        </Button>
      </Popover>,
    )

    const menu = screen.getByRole('menu')
    // Trigger right (140) + gap (4) = 144, aligned with trigger top (120).
    expect(menu).toHaveStyle({ left: '144px', top: '120px' })

    // Move trigger near right viewport edge (jsdom innerWidth defaults to 1024): flips to left.
    anchor = new DOMRect(900, 120, 40, 28)
    fireEvent.resize(window)
    // Trigger left (900) - panel width (200) - gap (4) = 696.
    expect(menu).toHaveStyle({ left: '696px', top: '120px' })
  })
})
