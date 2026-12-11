import { act } from '@testing-library/react'

/** Dispatches `event` on `target` inside act, so the shortcut handlers' updates flush. */
export function dispatchInAct(target: EventTarget, event: Event) {
  act(() => {
    target.dispatchEvent(event)
  })
}

export function runWorkspaceHotkey(hotkey: string, target?: Element) {
  const parts = hotkey.split('+')
  const key = parts.at(-1) ?? ''
  ;(target ?? window).dispatchEvent(
    new KeyboardEvent('keydown', {
      key: key.toLowerCase(),
      code: key.length === 1 ? `Key${key.toUpperCase()}` : key,
      ctrlKey: parts.includes('Mod'),
      altKey: parts.includes('Alt'),
      shiftKey: parts.includes('Shift'),
      cancelable: true,
      bubbles: true,
    }),
  )
}
