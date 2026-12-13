import { detectPlatform, getHotkeyManager } from '@tanstack/react-hotkeys'
import { act, fireEvent, render, renderHook } from '@testing-library/react'
import { useLayoutEffect } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type StableHotkeyOptions, useStableHotkey } from '../useStableHotkey'

const RERENDERS = 50

function options(enabled: boolean) {
  return {
    enabled,
    preventDefault: true,
    stopPropagation: true,
    ignoreInputs: false,
    conflictBehavior: 'allow',
  } satisfies StableHotkeyOptions
}

describe('useStableHotkey', () => {
  afterEach(() => vi.restoreAllMocks())

  it('fires the latest callback while enabled', () => {
    const first = vi.fn()
    const latest = vi.fn()
    const view = renderHook(
      ({ callback, enabled }) => useStableHotkey('Enter', callback, options(enabled)),
      {
        initialProps: { callback: first, enabled: true },
      },
    )
    view.rerender({ callback: latest, enabled: true })

    fireEvent.keyDown(document, { key: 'Enter' })
    expect(first).not.toHaveBeenCalled()
    expect(latest).toHaveBeenCalledTimes(1)

    view.rerender({ callback: latest, enabled: false })
    fireEvent.keyDown(document, { key: 'Enter' })
    expect(latest).toHaveBeenCalledTimes(1)
    view.unmount()
  })

  it('does not touch the hotkey manager when it re-renders with the same options', () => {
    const view = renderHook(({ callback }) => useStableHotkey('Enter', callback, options(true)), {
      initialProps: { callback: vi.fn() },
    })
    // `useHotkey` called setOptions per render, copying every registration and notifying.
    const setState = vi.spyOn(getHotkeyManager().registrations, 'setState')

    for (let index = 0; index < RERENDERS; index += 1) view.rerender({ callback: vi.fn() })

    expect(setState).not.toHaveBeenCalled()
    view.unmount()
  })

  // PR 391 review R2 P3-2: options reached the manager in a passive effect, which can run after
  // paint, so a key pressed right after the render that enabled a hotkey still saw it disabled.
  it('has the options of a render in place before that render paints', () => {
    const pressed = vi.fn()
    function Overlay({ open }: { readonly open: boolean }) {
      useStableHotkey('Enter', pressed, options(open))
      return null
    }
    /** Presses Enter from a layout effect: after the commit, before passive effects and paint. */
    function PressAfterCommit({ open }: { readonly open: boolean }) {
      useLayoutEffect(() => {
        if (open) fireEvent.keyDown(document, { key: 'Enter' })
      }, [open])
      return null
    }
    const view = render(
      <>
        <Overlay open={false} />
        <PressAfterCommit open={false} />
      </>,
    )

    view.rerender(
      <>
        <Overlay open />
        <PressAfterCommit open />
      </>,
    )

    expect(pressed).toHaveBeenCalledTimes(1)
    view.unmount()
  })

  // The manager parses `Mod` by platform itself; the hook also registers the canonical spelling,
  // as `useHotkey` does, so conflict checks compare the same strings.
  it('fires a platform-dependent hotkey on this platform', () => {
    const pressed = vi.fn()
    const view = renderHook(() => useStableHotkey('Mod+K', pressed, options(true)))
    const mac = detectPlatform() === 'mac'

    fireEvent.keyDown(document, { key: 'k', metaKey: mac, ctrlKey: !mac })

    expect(pressed).toHaveBeenCalledTimes(1)
    view.unmount()
  })
})

/*
 * TanStack Hotkeys 0.13 and 0.19 changed where `ignoreInputs` skips a key: Enter and Space on
 * buttons and links, navigation keys inside ARIA widgets, and read-only or checkbox inputs moved.
 * `useStableHotkey` keeps the 0.10 rule: `ignoreInputs` skips text fields, and only them.
 */
describe('useStableHotkey focus rules', () => {
  function press(target: Element, init: KeyboardEventInit) {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
    act(() => {
      target.dispatchEvent(event)
    })
    return event
  }

  function focused(markup: string, selector: string) {
    const host = document.createElement('div')
    host.innerHTML = markup
    document.body.append(host)
    const element = host.querySelector<HTMLElement>(selector)
    if (!element) throw new Error(`no ${selector}`)
    act(() => element.focus())
    expect(document.activeElement).toBe(element)
    return { element, remove: () => host.remove() }
  }

  function withIgnoreInputs(ignoreInputs: boolean) {
    return { ...options(true), ignoreInputs }
  }

  const widgets = [
    ['a button', '<button type="button" id="t">Row</button>'],
    ['a link', '<a href="#x" id="t">Row</a>'],
    [
      'a role="tree" row',
      '<div role="tree"><button type="button" role="treeitem" id="t">Row</button></div>',
    ],
    [
      'a role="menu" item',
      '<div role="menu"><button type="button" role="menuitem" id="t">Row</button></div>',
    ],
    [
      'a role="listbox" option',
      '<div role="listbox"><div role="option" tabindex="0" id="t">Row</div></div>',
    ],
    [
      'a role="grid" cell',
      '<div role="grid"><div role="gridcell" tabindex="0" id="t">Row</div></div>',
    ],
    [
      'a role="tablist" tab',
      '<div role="tablist"><button type="button" role="tab" id="t">Row</button></div>',
    ],
    [
      'a role="dialog" button',
      '<div role="dialog"><button type="button" id="t">Row</button></div>',
    ],
  ] as const

  it.each(widgets)('fires Enter and the arrows on %s when it ignores inputs', (_name, markup) => {
    const pressed = vi.fn()
    const enter = renderHook(() => useStableHotkey('Enter', pressed, withIgnoreInputs(true)))
    const down = renderHook(() => useStableHotkey('ArrowDown', pressed, withIgnoreInputs(true)))
    const left = renderHook(() => useStableHotkey('ArrowLeft', pressed, withIgnoreInputs(true)))
    const { element, remove } = focused(markup, '#t')

    const enterEvent = press(element, { key: 'Enter' })
    press(element, { key: 'ArrowDown' })
    press(element, { key: 'ArrowLeft' })

    expect(pressed).toHaveBeenCalledTimes(3)
    // Enter on a focused row is the hotkey's, not a click on the row.
    expect(enterEvent.defaultPrevented).toBe(true)
    remove()
    enter.unmount()
    down.unmount()
    left.unmount()
  })

  const textFields = [
    ['a text input', '<input id="t" />'],
    ['a read-only input', '<input id="t" readonly />'],
    ['a checkbox', '<input id="t" type="checkbox" />'],
    ['a textarea', '<textarea id="t"></textarea>'],
    ['a select', '<select id="t"><option>a</option></select>'],
    ['contenteditable content', '<div id="t" contenteditable="true" tabindex="0">x</div>'],
  ] as const

  it.each(textFields)('skips %s when it ignores inputs, without touching the key', (_n, markup) => {
    const pressed = vi.fn()
    const view = renderHook(() => useStableHotkey('ArrowDown', pressed, withIgnoreInputs(true)))
    const { element, remove } = focused(markup, '#t')
    // jsdom has no layout, so it does not report contenteditable on its own.
    if (element.hasAttribute('contenteditable')) {
      Object.defineProperty(element, 'isContentEditable', { configurable: true, value: true })
    }

    const event = press(element, { key: 'ArrowDown' })

    expect(pressed).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
    remove()
    view.unmount()
  })

  it.each(textFields)('fires from %s when it does not ignore inputs', (_n, markup) => {
    const pressed = vi.fn()
    const view = renderHook(() => useStableHotkey('Enter', pressed, withIgnoreInputs(false)))
    const { element, remove } = focused(markup, '#t')

    const event = press(element, { key: 'Enter' })

    expect(pressed).toHaveBeenCalledOnce()
    expect(event.defaultPrevented).toBe(true)
    remove()
    view.unmount()
  })

  it('stops propagation only when asked, and leaves the default when asked', () => {
    const pressed = vi.fn()
    const onWindowKeyDown = vi.fn()
    window.addEventListener('keydown', onWindowKeyDown)
    const view = renderHook(
      ({ stop }) =>
        useStableHotkey('Enter', pressed, {
          ...options(true),
          preventDefault: false,
          stopPropagation: stop,
        }),
      { initialProps: { stop: true } },
    )

    expect(press(document.body, { key: 'Enter' }).defaultPrevented).toBe(false)
    expect(onWindowKeyDown).not.toHaveBeenCalled()

    view.rerender({ stop: false })
    press(document.body, { key: 'Enter' })
    expect(onWindowKeyDown).toHaveBeenCalledOnce()
    expect(pressed).toHaveBeenCalledTimes(2)
    window.removeEventListener('keydown', onWindowKeyDown)
    view.unmount()
  })

  it('ignores the key with an extra modifier', () => {
    const pressed = vi.fn()
    const view = renderHook(() => useStableHotkey('Enter', pressed, options(true)))

    press(document.body, { key: 'Enter', shiftKey: true })
    press(document.body, { key: 'Enter', altKey: true })

    expect(pressed).not.toHaveBeenCalled()
    view.unmount()
  })

  /*
   * TanStack Hotkeys 0.22 matches no key while an input method composes text, and offers no option
   * to match it: 0.10 fired here. Pinned so a later upgrade that changes it again shows up.
   */
  it('does not fire while an IME composes text', () => {
    const pressed = vi.fn()
    const view = renderHook(() => useStableHotkey('Enter', pressed, options(true)))

    const event = press(document.body, { key: 'Enter', isComposing: true })

    expect(pressed).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
    view.unmount()
  })
})
