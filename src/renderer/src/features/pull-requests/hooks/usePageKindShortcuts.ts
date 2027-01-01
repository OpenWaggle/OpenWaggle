import { useEffect, useLayoutEffect, useRef } from 'react'
import { usesAppleShortcuts } from '@/shared/lib/shortcut-display'

/** Spelled out, as a reserved chord (`RESERVED_SHORTCUT_KEYS`): the tabs' tooltips show them. */
export const PREVIOUS_TAB_BINDING = { key: '[', mod: true, shift: true } as const
export const NEXT_TAB_BINDING = { key: ']', mod: true, shift: true } as const

/** The physical keys: `[` and `]` on a US layout (`event.key` is `{` and `}` with Shift held). */
const PREVIOUS_CODE = 'BracketLeft'
const NEXT_CODE = 'BracketRight'

/**
 * Mod+Shift+[ and Mod+Shift+] (Ctrl+Shift on Windows and Linux) go to the previous and next tab of
 * Pull requests & Issues. Registered while the page shows, so they belong to it and free the chord
 * elsewhere. They are not Mod+1 and Mod+2, which open the pinned Sessions
 * (`usePinnedSessionShortcuts`). A plain listener and not a hotkey hook: a lazy import of the
 * hotkey library's hooks moved them into a chunk of their own, one more request at chat-ready for
 * every start. The chord fires from a text field too, as the tab keys do not need one.
 */
export function usePageKindShortcuts(step: (direction: 1 | -1) => void) {
  const stepRef = useRef(step)
  useLayoutEffect(() => {
    stepRef.current = step
  })

  useEffect(() => {
    const mac = usesAppleShortcuts()
    function onKeyDown(event: KeyboardEvent) {
      const mod = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
      if (!mod || !event.shiftKey || event.altKey || event.repeat) return
      const direction = event.code === PREVIOUS_CODE ? -1 : event.code === NEXT_CODE ? 1 : null
      if (direction === null) return
      // A dialog holds the keys while it is open: switching tab would drop what it holds.
      if (document.querySelector('dialog[open], [aria-modal="true"]') !== null) return
      event.preventDefault()
      event.stopPropagation()
      stepRef.current(direction)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])
}
