import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useEffect, useRef, useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { Button } from '../Button'
import { Popover } from '../Popover'
import { RightSidebarSheet } from '../RightSidebarSheet'

function sheet(open: boolean, onOpenChange: (open: boolean) => void) {
  return (
    <>
      <Button>Open sidebar</Button>
      <RightSidebarSheet open={open} onOpenChange={onOpenChange}>
        <Button>Sidebar action</Button>
      </RightSidebarSheet>
    </>
  )
}

/** A panel that opens at one place: it moves focus to its second control as it mounts. */
function PanelOpenedAtAPlace() {
  const place = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    place.current?.focus()
  }, [])
  return (
    <>
      <Button>First control</Button>
      <Button ref={place}>The place</Button>
    </>
  )
}

describe('RightSidebarSheet', () => {
  // Fails when the open effect samples the opener after the panel's mount effect has moved focus
  // inside (`!aside.contains(document.activeElement) ? document.activeElement : null`), so it keeps
  // none and closing focuses `focusFallback`.
  it('keeps focus its panel moved inside as it opened, and gives it back to the opener', async () => {
    function sheetAtAPlace(open: boolean) {
      return (
        <>
          <Button>Open sidebar</Button>
          <Button ref={fallback}>Fallback</Button>
          <RightSidebarSheet open={open} onOpenChange={vi.fn()} focusFallback={fallback}>
            {open ? <PanelOpenedAtAPlace /> : null}
          </RightSidebarSheet>
        </>
      )
    }
    const fallback: { current: HTMLButtonElement | null } = { current: null }
    const view = render(sheetAtAPlace(false))
    screen.getByRole('button', { name: 'Open sidebar' }).focus()

    view.rerender(sheetAtAPlace(true))
    await Promise.resolve()
    expect(screen.getByRole('button', { name: 'The place' })).toHaveFocus()

    view.rerender(sheetAtAPlace(false))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Open sidebar' })).toHaveFocus())
  })

  it('traps focus, handles Escape, and restores its opener on close', async () => {
    const onOpenChange = vi.fn()
    const view = render(sheet(false, onOpenChange))
    const opener = screen.getByRole('button', { name: 'Open sidebar' })
    opener.focus()

    view.rerender(sheet(true, onOpenChange))

    const dialog = screen.getByRole('dialog', { name: 'Right sidebar' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Sidebar action' })).toHaveFocus(),
    )

    fireEvent.keyDown(document, { key: 'Tab' })
    expect(dialog).toHaveFocus()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onOpenChange).toHaveBeenCalledWith(false)

    view.rerender(sheet(false, onOpenChange))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Open sidebar' })).toHaveFocus())
  })

  it('yields Escape and focus trapping to a modal opened above the sheet', async () => {
    const onOpenChange = vi.fn()
    render(
      <>
        {sheet(true, onOpenChange)}
        <dialog aria-label="Image viewer" open>
          <Button>Viewer action</Button>
        </dialog>
      </>,
    )
    const viewerAction = screen.getByRole('button', { name: 'Viewer action' })
    viewerAction.focus()

    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.keyDown(document, { key: 'Tab' })

    expect(onOpenChange).not.toHaveBeenCalled()
    expect(viewerAction).toHaveFocus()
  })

  // A menu drawn in the top layer is still inside the sheet's DOM, and its Escape belongs to it:
  // the Files editor's language menu at a narrow window closed the whole panel with it.
  it('leaves Escape to a menu open inside it', async () => {
    const onOpenChange = vi.fn()
    render(
      <RightSidebarSheet open onOpenChange={onOpenChange}>
        <Popover
          open
          onOpenChange={vi.fn()}
          escapeClipping
          role="menu"
          trigger={<Button>Menu trigger</Button>}
        >
          <Button role="menuitem">Menu item</Button>
        </Popover>
      </RightSidebarSheet>,
    )
    const item = screen.getByRole('menuitem', { name: 'Menu item' })
    item.focus()

    fireEvent.keyDown(item, { key: 'Escape' })

    expect(onOpenChange).not.toHaveBeenCalled()
  })

  // A menu inside a dialog inside the panel: one layer for each Escape. The menu closes first,
  // then the dialog (its own native cancel; jsdom has none), and only then the sheet.
  it('leaves each Escape to the innermost layer: a menu in a dialog in the sheet', () => {
    const onOpenChange = vi.fn()
    function NestedLayers() {
      const [menuOpen, setMenuOpen] = useState(true)
      return (
        <RightSidebarSheet open onOpenChange={onOpenChange}>
          <Button>Panel action</Button>
          <dialog open aria-label="Nested dialog">
            <Button>Dialog action</Button>
            <Popover
              open={menuOpen}
              onOpenChange={setMenuOpen}
              escapeClipping
              role="menu"
              trigger={<Button>Menu trigger</Button>}
            >
              <Button role="menuitem">Menu item</Button>
            </Popover>
          </dialog>
        </RightSidebarSheet>
      )
    }
    render(<NestedLayers />)

    fireEvent.keyDown(screen.getByRole('menuitem', { name: 'Menu item' }), { key: 'Escape' })

    expect(screen.queryByRole('menuitem', { name: 'Menu item' })).not.toBeInTheDocument()
    expect(onOpenChange).not.toHaveBeenCalled()

    fireEvent.keyDown(screen.getByRole('button', { name: 'Dialog action' }), { key: 'Escape' })

    expect(onOpenChange).not.toHaveBeenCalled()

    fireEvent.keyDown(screen.getByRole('button', { name: 'Panel action' }), { key: 'Escape' })

    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false)
  })
})
