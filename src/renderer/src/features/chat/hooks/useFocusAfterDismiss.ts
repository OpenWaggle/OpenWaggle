import { useEffect, useLayoutEffect, useRef } from 'react'
import { focusComposerInput } from '../lib/pending-request-focus'

/** Marks a notice's Dismiss button. */
export const NOTICE_DISMISS_ATTRIBUTE = 'data-notice-dismiss'
const DISMISS_SELECTOR = `[${NOTICE_DISMISS_ATTRIBUTE}]`

/**
 * Where focus goes once a notice is dismissed from the keyboard: to the Dismiss of the notice that
 * takes its place, or to the composer when no notice is left. The focused Dismiss went with its
 * notice and focus fell to the page's body, from where Tab starts again at the window's top. A
 * pointer's click leaves focus where it is: only a click from a key has a `detail` of 0.
 */
export function useFocusAfterDismiss(notices: readonly unknown[]) {
  const stackRef = useRef<HTMLOutputElement>(null)
  const dismissedAt = useRef<number | null>(null)
  useLayoutEffect(() => {
    const index = dismissedAt.current
    if (index === null) return
    dismissedAt.current = null
    const buttons = [...(stackRef.current?.querySelectorAll<HTMLElement>(DISMISS_SELECTOR) ?? [])]
    const next = buttons[Math.min(index, buttons.length - 1)]
    if (next) next.focus()
    else focusComposerInput()
  }, [notices])
  // The stack mounts with its first notice. Its capture listener sees the Dismiss's click before
  // the Dismiss's own handler removes the notice.
  const shown = notices.length > 0
  useEffect(() => {
    const stack = stackRef.current
    if (!shown || !stack) return undefined
    const noteDismiss = (event: MouseEvent) => {
      if (event.detail !== 0 || !(event.target instanceof Element)) return
      const button = event.target.closest(DISMISS_SELECTOR)
      if (!button) return
      dismissedAt.current = [...stack.querySelectorAll(DISMISS_SELECTOR)].indexOf(button)
    }
    stack.addEventListener('click', noteDismiss, true)
    return () => stack.removeEventListener('click', noteDismiss, true)
  }, [shown])
  return stackRef
}
