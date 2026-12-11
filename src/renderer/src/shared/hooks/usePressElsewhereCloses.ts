import { type RefObject, useEffect } from 'react'

/**
 * Closes a list that typing opened, the composer's `@` list or slash menu, on a press outside
 * `ref`, and lets that press act: Send sends and a press in the editor places the caret. Typing
 * opened the list, not a press, so a press elsewhere is not one meant for it. `useClickOutside`,
 * which keeps the press from reaching anything, is for menus a press opened.
 */
export function usePressElsewhereCloses(ref: RefObject<HTMLElement | null>, onClose: () => void) {
  useEffect(() => {
    function closeOnPressElsewhere(event: MouseEvent) {
      const target = event.target
      if (ref.current && target instanceof Node && !ref.current.contains(target)) onClose()
    }
    document.addEventListener('mousedown', closeOnPressElsewhere)
    return () => document.removeEventListener('mousedown', closeOnPressElsewhere)
  }, [ref, onClose])
}
