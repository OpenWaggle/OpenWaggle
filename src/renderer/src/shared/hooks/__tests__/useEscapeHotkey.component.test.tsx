import { act, render } from '@testing-library/react'
import { type ReactNode, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Button } from '@/shared/ui/Button'
import { hasEnabledEscapeHandler, useEscapeHotkey } from '../useEscapeHotkey'

/*
 * TanStack Hotkeys 0.24 and 0.31 hand Escape to an open modal `<dialog>` or popover, and to a
 * focused `role="dialog"`, `role="menu"` or expanded combobox, before any document hotkey. These
 * pin the shared stack to its 0.10 behaviour: the topmost enabled handler takes Escape wherever
 * focus is, prevents the default and stops propagation.
 */

function Overlay({
  label,
  onEscape,
  enabled = true,
  shouldHandle,
  children,
}: {
  readonly label: string
  readonly onEscape: () => void
  readonly enabled?: boolean
  readonly shouldHandle?: (event: KeyboardEvent) => boolean
  readonly children?: ReactNode
}) {
  useEscapeHotkey(onEscape, { enabled, ...(shouldHandle ? { shouldHandle } : {}) })
  return <section aria-label={label}>{children}</section>
}

function pressEscape(target: Element | Document, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', {
    key: 'Escape',
    code: 'Escape',
    bubbles: true,
    cancelable: true,
    ...init,
  })
  act(() => {
    target.dispatchEvent(event)
  })
  return event
}

function focus(element: HTMLElement) {
  act(() => element.focus())
  expect(document.activeElement).toBe(element)
  return element
}

describe('useEscapeHotkey', () => {
  afterEach(() => vi.restoreAllMocks())

  it('closes from a text field inside a role="dialog" element', () => {
    const onEscape = vi.fn()
    const view = render(
      <Overlay label="Picker" onEscape={onEscape}>
        <div role="dialog" aria-label="Picker dialog">
          <input aria-label="Search" />
        </div>
      </Overlay>,
    )

    const event = pressEscape(focus(view.getByRole('textbox', { name: 'Search' })))

    expect(onEscape).toHaveBeenCalledOnce()
    expect(event.defaultPrevented).toBe(true)
  })

  it('closes from a role="alertdialog" element', () => {
    const onEscape = vi.fn()
    const view = render(
      <Overlay label="Confirm" onEscape={onEscape}>
        <div role="alertdialog" aria-label="Confirm discard">
          <Button variant="unstyled" type="button">
            Discard
          </Button>
        </div>
      </Overlay>,
    )

    pressEscape(focus(view.getByRole('button', { name: 'Discard' })))

    expect(onEscape).toHaveBeenCalledOnce()
  })

  it('closes from a menu item inside a role="menu" element', () => {
    const onEscape = vi.fn()
    const view = render(
      <Overlay label="Menu" onEscape={onEscape}>
        <div role="menu" aria-label="Actions">
          <Button variant="unstyled" type="button" role="menuitem">
            Rename
          </Button>
        </div>
      </Overlay>,
    )

    const event = pressEscape(focus(view.getByRole('menuitem', { name: 'Rename' })))

    expect(onEscape).toHaveBeenCalledOnce()
    expect(event.defaultPrevented).toBe(true)
  })

  it('closes from an expanded combobox and from an expanded popup button', () => {
    const onEscape = vi.fn()
    const view = render(
      <Overlay label="Picker" onEscape={onEscape}>
        <input role="combobox" aria-expanded="true" aria-controls="options" aria-label="Model" />
        <Button variant="unstyled" type="button" aria-haspopup="menu" aria-expanded="true">
          More
        </Button>
      </Overlay>,
    )

    pressEscape(focus(view.getByRole('combobox', { name: 'Model' })))
    pressEscape(focus(view.getByRole('button', { name: 'More' })))

    expect(onEscape).toHaveBeenCalledTimes(2)
  })

  it('takes Escape from an open modal <dialog> so its native cancel does not run', () => {
    const onEscape = vi.fn()
    const view = render(
      <Overlay label="Settings" onEscape={onEscape}>
        <dialog open aria-label="Settings dialog">
          <input aria-label="Name" />
        </dialog>
      </Overlay>,
    )
    const dialog = view.getByRole('dialog', { name: 'Settings dialog' })
    // jsdom has no `:modal`; Chromium reports a modal dialog's resolved `closedBy` this way.
    Object.defineProperty(dialog, 'closedBy', { configurable: true, value: 'closerequest' })

    const event = pressEscape(focus(view.getByRole('textbox', { name: 'Name' })))

    expect(onEscape).toHaveBeenCalledOnce()
    expect(event.defaultPrevented).toBe(true)
  })

  it('closes only the topmost handler, in stack order, from inside a menu in a dialog', () => {
    const closeDialog = vi.fn()
    const closeMenu = vi.fn()
    function Stack({ menuOpen }: { readonly menuOpen: boolean }) {
      return (
        <Overlay label="Dialog" onEscape={closeDialog}>
          <div role="dialog" aria-label="Dialog">
            <Overlay label="Menu" onEscape={closeMenu} enabled={menuOpen}>
              <div role="menu" aria-label="Menu">
                <Button variant="unstyled" type="button" role="menuitem">
                  Item
                </Button>
              </div>
            </Overlay>
          </div>
        </Overlay>
      )
    }
    const view = render(<Stack menuOpen={false} />)
    const item = focus(view.getByRole('menuitem', { name: 'Item' }))

    pressEscape(item)
    expect(closeDialog).toHaveBeenCalledOnce()
    expect(closeMenu).not.toHaveBeenCalled()

    // Opening the menu moves it above the dialog that mounted with it.
    view.rerender(<Stack menuOpen />)
    pressEscape(item)
    expect(closeMenu).toHaveBeenCalledOnce()
    expect(closeDialog).toHaveBeenCalledOnce()

    view.rerender(<Stack menuOpen={false} />)
    pressEscape(item)
    expect(closeMenu).toHaveBeenCalledOnce()
    expect(closeDialog).toHaveBeenCalledTimes(2)
  })

  it('stops the key at the document, so window listeners never see a handled Escape', () => {
    const onEscape = vi.fn()
    const onWindowKeyDown = vi.fn()
    window.addEventListener('keydown', onWindowKeyDown)
    render(<Overlay label="Panel" onEscape={onEscape} />)

    pressEscape(document.body)

    expect(onEscape).toHaveBeenCalledOnce()
    expect(onWindowKeyDown).not.toHaveBeenCalled()
    window.removeEventListener('keydown', onWindowKeyDown)
  })

  it('leaves Escape untouched when the topmost handler defers or when nothing is enabled', () => {
    const onEscape = vi.fn()
    const lower = vi.fn()
    const view = render(
      <>
        <Overlay label="Lower" onEscape={lower} />
        <Overlay label="Sheet" onEscape={onEscape} shouldHandle={() => false} />
      </>,
    )

    const deferred = pressEscape(document.body)
    expect(onEscape).not.toHaveBeenCalled()
    expect(lower).not.toHaveBeenCalled()
    expect(deferred.defaultPrevented).toBe(false)

    view.rerender(<Overlay label="Lower" onEscape={lower} enabled={false} />)
    expect(hasEnabledEscapeHandler()).toBe(false)
    expect(pressEscape(document.body).defaultPrevented).toBe(false)
    expect(lower).not.toHaveBeenCalled()
  })

  it('ignores Escape with a modifier or while an IME composes, and handles a held key', () => {
    const onEscape = vi.fn()
    render(<Overlay label="Panel" onEscape={onEscape} />)

    pressEscape(document.body, { shiftKey: true })
    pressEscape(document.body, { metaKey: true })
    // This Escape cancels the composition; closing the overlay would lose the text.
    const composing = pressEscape(document.body, { isComposing: true })
    expect(onEscape).not.toHaveBeenCalled()
    expect(composing.defaultPrevented).toBe(false)

    pressEscape(document.body, { repeat: true })
    expect(onEscape).toHaveBeenCalledTimes(1)
  })

  it('uses the latest render, before it paints, and stops listening once every handler unmounts', () => {
    const first = vi.fn()
    const latest = vi.fn()
    const view = render(<Overlay label="Panel" onEscape={first} />)
    view.rerender(<Overlay label="Panel" onEscape={latest} />)

    pressEscape(document.body)
    expect(first).not.toHaveBeenCalled()
    expect(latest).toHaveBeenCalledOnce()

    view.unmount()
    expect(pressEscape(document.body).defaultPrevented).toBe(false)
    expect(latest).toHaveBeenCalledOnce()
  })

  it('closes a component that toggles its own handler', () => {
    function Toggle() {
      const [open, setOpen] = useState(true)
      useEscapeHotkey(() => setOpen(false), { enabled: open })
      return open ? <div role="menu" aria-label="Open menu" /> : null
    }
    const view = render(<Toggle />)

    pressEscape(document.body)

    expect(view.queryByRole('menu')).not.toBeInTheDocument()
  })
})
