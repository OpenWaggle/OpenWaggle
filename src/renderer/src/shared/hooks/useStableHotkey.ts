import {
  getHotkeyManager,
  type Hotkey,
  type HotkeyCallback,
  useDefaultHotkeysOptions,
} from '@tanstack/react-hotkeys'
import { useLayoutEffect, useRef } from 'react'
import { isTextEntryKeyEvent } from './hotkey-input-policy'

export interface StableHotkeyOptions {
  readonly enabled: boolean
  readonly preventDefault: boolean
  readonly stopPropagation: boolean
  /** Skip the key while focus is in a text field (`isTextEntryKeyEvent`), and only then. */
  readonly ignoreInputs: boolean
  readonly conflictBehavior: 'allow' | 'warn'
}

/**
 * `useHotkey` for components that render often, such as the composer while a Run streams.
 *
 * `@tanstack/react-hotkeys` calls `setOptions` from an effect after every render, and each
 * `setOptions` copies the manager's whole registration map and notifies its store. This registers
 * once per key, reads the latest callback through a ref, and passes options to the manager only
 * when one of them changes; a disabled hotkey stays registered, as with `useHotkey`.
 *
 * Every option is explicit, and the hook owns the parts whose library defaults moved: the manager
 * gets `preventDefault`, `stopPropagation` and `ignoreInputs` off, and the hook skips text fields,
 * prevents the default and stops propagation itself. Buttons, links and ARIA widgets (menus,
 * trees, listboxes) keep no key from it, as with TanStack Hotkeys 0.10.
 *
 * Not for Escape: the manager hands Escape to any open modal `<dialog>`, popover, `role="dialog"`
 * or `role="menu"` before a document hotkey sees it. Escape goes through `useEscapeHotkey`.
 *
 * It applies the provider's default options, read when it registers, and the manager resolves the
 * platform's spelling of the key (`Mod+K` is Meta on macOS, Control elsewhere). Options reach the
 * manager in a layout effect, before the browser paints the commit that changed them: a key pressed
 * right after an overlay opens sees the options of that render, not the one before it.
 */
export function useStableHotkey(
  /** A hotkey string; an object would register again on every render. */
  hotkey: Hotkey,
  callback: HotkeyCallback,
  options: StableHotkeyOptions,
) {
  const callbackRef = useRef(callback)
  const handleRef = useRef<ReturnType<ReturnType<typeof getHotkeyManager>['register']> | null>(null)
  const optionsRef = useRef(options)
  const defaults = useDefaultHotkeysOptions().hotkey
  const defaultsRef = useRef(defaults)
  const { enabled, preventDefault, stopPropagation, ignoreInputs, conflictBehavior } = options

  useLayoutEffect(() => {
    callbackRef.current = callback
    optionsRef.current = options
  })

  useLayoutEffect(() => {
    const { target: _target, ...defaultOptions } = defaultsRef.current ?? {}
    const handle = getHotkeyManager().register(
      hotkey,
      (event, context) => {
        const current = optionsRef.current
        if (current.ignoreInputs && isTextEntryKeyEvent(event)) return
        if (current.preventDefault) event.preventDefault()
        if (current.stopPropagation) event.stopPropagation()
        callbackRef.current(event, context)
      },
      { ...managerOptions(defaultOptions, optionsRef.current), target: document },
    )
    handleRef.current = handle
    return () => {
      handleRef.current = null
      handle.unregister()
    }
  }, [hotkey])

  useLayoutEffect(() => {
    const next = { enabled, preventDefault, stopPropagation, ignoreInputs, conflictBehavior }
    const { target: _target, ...defaultOptions } = defaults ?? {}
    optionsRef.current = next
    defaultsRef.current = defaults
    handleRef.current?.setOptions(managerOptions(defaultOptions, next))
  }, [defaults, enabled, preventDefault, stopPropagation, ignoreInputs, conflictBehavior])
}

function managerOptions(defaultOptions: object, options: StableHotkeyOptions) {
  return {
    ...defaultOptions,
    enabled: options.enabled,
    conflictBehavior: options.conflictBehavior,
    // Applied by the hook's callback, so the library's defaults for them cannot change behaviour.
    preventDefault: false,
    stopPropagation: false,
    ignoreInputs: false,
  }
}
