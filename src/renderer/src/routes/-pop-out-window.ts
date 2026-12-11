import type { SessionId } from '@shared/types/brand'
import { type ReactNode, useSyncExternalStore } from 'react'
import { cancelPopOutNavigation, type PopOutPosition } from '@/features/session-pop-out'
import { loadPopOutShell } from '@/shell'
import type { GuardedNavigation } from './-pop-out-boot'

/** A Session pop-out's page once its chunks are in (`-pop-out-boot.ts`). */
interface PopOutWindow {
  readonly guard: (input: GuardedNavigation) => PopOutPosition | undefined
  readonly element: ReactNode
}

let loaded: PopOutWindow | null = null
let loading: Promise<PopOutWindow> | null = null
const listeners = new Set<() => void>()

/**
 * Fetches everything a Session pop-out runs, in one chunk that loads the rest: the main window's
 * entry holds only this import. A failed fetch is tried again by the next navigation, and the
 * router shows its error state meanwhile instead of a blank window.
 */
function loadPopOutWindow(sessionId: SessionId) {
  loading ??= import('./-pop-out-boot')
    .then((boot) => boot.bootPopOutWindow(sessionId, loadPopOutShell))
    .then((window) => {
      loaded = window
      for (const listener of [...listeners]) listener()
      return window
    })
    .catch((error: unknown) => {
      loading = null
      throw error
    })
  return loading
}

/**
 * The pop-out's root `beforeLoad`. The first navigation waits for the pop-out's chunks; every later
 * one is guarded in the same task, as the guard must (`popOutNavigationDecision`).
 */
export function guardPopOutNavigation(sessionId: SessionId) {
  const guard = (input: GuardedNavigation, window: PopOutWindow) => {
    const back = window.guard(input)
    if (back !== undefined) cancelPopOutNavigation(sessionId, back)
  }
  return (input: GuardedNavigation) =>
    loaded === null
      ? loadPopOutWindow(sessionId).then((window) => guard(input, window))
      : guard(input, loaded)
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The pop-out's page, its shell around its chat; `null` until its chunks are in. */
export function usePopOutWindowElement() {
  return useSyncExternalStore(subscribe, () => loaded?.element ?? null)
}
