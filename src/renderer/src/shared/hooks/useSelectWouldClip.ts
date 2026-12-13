import { type RefObject, useLayoutEffect, useRef } from 'react'
import { useTextWouldClip } from './useTextWouldClip'

/** What a native select takes beyond its text, in rem: its border, padding and menu arrow. */
const SELECT_CHROME_REM = 3

/**
 * The control to focus in the field after it changes form: the chosen option, else the select. One
 * selector list would match the first radio before a checked later one.
 */
function controlAfterSwitch(field: HTMLElement) {
  return (
    field.querySelector<HTMLElement>('input:checked') ??
    field.querySelector<HTMLElement>('select, input')
  )
}

/**
 * Whether a select filling `fieldRef` would cut any of `texts`, kept current as the field resizes
 * and as the interface scale changes: a question then offers its choices as a list that wraps
 * instead. Focus in the field stays there when it changes form: an opened card focuses its select
 * before the first measure, and the list that replaced it had left focus nowhere.
 */
export function useSelectWouldClip(
  fieldRef: RefObject<HTMLElement | null>,
  texts: readonly string[],
  className: string,
) {
  const clips = useTextWouldClip(fieldRef, texts, className, SELECT_CHROME_REM)
  const hadFocus = useRef(false)
  useLayoutEffect(() => {
    const field = fieldRef.current
    if (!field) return
    const focusIn = () => {
      hadFocus.current = true
    }
    // A control removed while focused (the select the list replaces) does not count as left.
    const focusOut = (event: FocusEvent) => {
      const left = event.target
      queueMicrotask(() => {
        if (left instanceof Node && left.isConnected) {
          hadFocus.current = field.contains(document.activeElement)
        }
      })
    }
    field.addEventListener('focusin', focusIn)
    field.addEventListener('focusout', focusOut)
    return () => {
      field.removeEventListener('focusin', focusIn)
      field.removeEventListener('focusout', focusOut)
    }
  }, [fieldRef])
  useLayoutEffect(() => {
    const field = fieldRef.current
    if (!hadFocus.current || !field || field.contains(document.activeElement)) return
    // Without scrolling the dock: an opened card's own reveal decides what shows (its title first).
    // The list shows its checked choice itself (`useCheckedChoiceInView`).
    controlAfterSwitch(field)?.focus({ preventScroll: true })
  }, [fieldRef, clips])
  return clips
}
