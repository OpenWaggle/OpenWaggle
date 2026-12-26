import { useEffect, useId, useLayoutEffect, useRef } from 'react'
import { isTextEntryKeyEvent } from './hotkey-input-policy'

const escapeStack: string[] = []
const escapeEnabledById = new Map<string, boolean>()

interface EscapeRegistration {
  readonly enabled: boolean
  readonly onEscape: () => void
  readonly shouldHandle: ((event: KeyboardEvent) => boolean) | undefined
}

/** The latest committed render of each mounted handler, set in a layout effect. */
const registrationsById = new Map<string, EscapeRegistration>()

function moveEscapeIdToTop(id: string) {
  const index = escapeStack.indexOf(id)
  if (index >= 0) {
    escapeStack.splice(index, 1)
  }
  escapeStack.push(id)
}

function topmostEnabledEscapeId() {
  for (let index = escapeStack.length - 1; index >= 0; index -= 1) {
    const id = escapeStack[index]
    if (id && escapeEnabledById.get(id) === true) {
      return id
    }
  }
  return null
}

/** Some Escape handler on the shared stack is live, so it owns the next Escape. */
export function hasEnabledEscapeHandler() {
  return topmostEnabledEscapeId() !== null
}

/**
 * Escape with no modifier, under any name a browser has used for it. Not while an input method
 * composes: Escape then cancels the composition, and closing the overlay would lose the text. Every
 * other hotkey and text field in the app skips those presses too.
 */
function isPlainEscape(event: KeyboardEvent) {
  if (event.isComposing) return false
  if (event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return false
  return (
    event.key === 'Escape' || event.key === 'Esc' || event.key === 'esc' || event.key === 'escape'
  )
}

/**
 * One document listener for the whole stack, rather than a TanStack Hotkeys registration: from
 * 0.24 the library hands Escape to any open modal `<dialog>` or popover, and from 0.31 to a focused
 * `role="dialog"`, `role="menu"` or expanded combobox, before a document hotkey sees it. That
 * skipped the stack inside every dialog and menu that uses it, and let the native dialog close
 * under a popover that should have closed first. The stack decides which overlay closes, so it
 * owns the key: the topmost enabled handler closes, prevents the default (a modal dialog's own
 * cancel included) and stops propagation, wherever focus is, as the 0.10 hotkey did.
 */
function handleEscapeKeyDown(event: KeyboardEvent) {
  if (!isPlainEscape(event)) return
  const id = topmostEnabledEscapeId()
  const registration = id === null ? undefined : registrationsById.get(id)
  if (!registration?.enabled || registration.shouldHandle?.(event) === false) return
  event.preventDefault()
  event.stopPropagation()
  registration.onEscape()
}

function register(id: string, registration: EscapeRegistration) {
  if (registrationsById.size === 0) document.addEventListener('keydown', handleEscapeKeyDown)
  registrationsById.set(id, registration)
}

function unregister(id: string) {
  registrationsById.delete(id)
  if (registrationsById.size === 0) document.removeEventListener('keydown', handleEscapeKeyDown)
}

/**
 * For `shouldHandle`: false while focus or the key press is in a field that takes typing, so the
 * field keeps its own Escape and what was typed in it.
 */
export function isEscapeOutsideTextEntry(event: KeyboardEvent) {
  return !isTextEntryKeyEvent(event)
}

interface EscapeHotkeyOptions {
  readonly enabled?: boolean
  /** Defer without cancelling the key's native default, such as a foreground dialog's Escape. */
  readonly shouldHandle?: (event: KeyboardEvent) => boolean
}

export function useEscapeHotkey(onEscape: () => void, options: EscapeHotkeyOptions = {}) {
  const id = useId()
  const enabled = options.enabled ?? true
  const registration: EscapeRegistration = {
    enabled,
    onEscape,
    shouldHandle: options.shouldHandle,
  }
  const registrationRef = useRef(registration)

  useEffect(() => {
    escapeStack.push(id)
    return () => {
      const index = escapeStack.indexOf(id)
      if (index >= 0) {
        escapeStack.splice(index, 1)
      }
      escapeEnabledById.delete(id)
    }
  }, [id])

  useEffect(() => {
    escapeEnabledById.set(id, enabled)
    if (enabled) {
      moveEscapeIdToTop(id)
    }
  }, [enabled, id])

  // Declared first so it registers before the update below runs on mount.
  useLayoutEffect(() => {
    register(id, registrationRef.current)
    return () => unregister(id)
  }, [id])

  // Before paint, so a key pressed right after a commit sees that render's handler.
  useLayoutEffect(() => {
    registrationRef.current = registration
    registrationsById.set(id, registration)
  })
}
