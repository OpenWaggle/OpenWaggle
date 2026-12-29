import { type RefObject, useEffect, useRef } from 'react'

const REQUEST_TITLE = 'h3[tabindex="-1"]'

/** A switch from inside the panel that should end with focus on the next request's title. */
export interface PendingTitleFocus {
  /** Marks the request, by its address, whose title takes focus once it shows. */
  readonly expect: (requestUrl: string) => void
  readonly isPendingFor: (requestUrl: string | null) => boolean
  readonly done: () => void
}

/**
 * Focus for a switch to another request that the person asked for from inside the inspector (the
 * next linked request after Unlink). The panel mounts anew for each request, so the control that
 * held focus is gone and focus would drop to the page: it goes to the new request's title once
 * that shows. The outer panel keeps the mark across the remount, and the mark names the next
 * request so the outgoing panel, which renders again before the switch lands, leaves it alone.
 */
export function usePendingTitleFocus() {
  const pending = useRef<string | null>(null)
  const focus: PendingTitleFocus = {
    expect: (requestUrl) => {
      pending.current = requestUrl
    },
    isPendingFor: (requestUrl) => requestUrl !== null && pending.current === requestUrl,
    done: () => {
      pending.current = null
    },
  }
  return focus
}

/** Focuses the shown request's title once it renders, if a switch from inside asked for it. */
export function useTitleFocusOnArrival(
  container: RefObject<HTMLElement | null>,
  requestUrl: string | null,
  focus: PendingTitleFocus,
) {
  useEffect(() => {
    if (!focus.isPendingFor(requestUrl)) return
    const title = container.current?.querySelector<HTMLElement>(REQUEST_TITLE)
    if (!title) return
    focus.done()
    title.focus()
  })
}
