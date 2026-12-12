import type { MainWindowNavigationRequest } from '@shared/types/session-pop-out'
import { broadcastToWindows } from './utils/broadcast'

/** Locations waiting for the main window, oldest first; a few is plenty for quick repeats. */
const PENDING_NAVIGATION_LIMIT = 8

/**
 * What the main window is asked to do, oldest first, until it takes it: it pulls, as it pulls
 * Session links, so a request made while it loads or is closed waits. A request the same as the
 * one before it is kept once. Asking brings the main window forward, and opens it again when it
 * has closed (`main-window-lifecycle.ts`): the pop-out floats above other apps, so a request made
 * there must not leave the main window behind them.
 *
 * A request does not outlive what it was for: one whose reveal threw is dropped, and `stale` drops
 * one a main window pulls late, as a Return whose pop-out did not close and is still open, which
 * would otherwise open that Session in a main window opened much later.
 */
export function createMainWindowRequests(
  revealMainWindow: () => void,
  stale: (request: MainWindowNavigationRequest) => boolean,
) {
  const pending: MainWindowNavigationRequest[] = []
  return {
    ask: (request: MainWindowNavigationRequest) => {
      const last = pending.at(-1)
      const added = last === undefined || JSON.stringify(last) !== JSON.stringify(request)
      if (added) pending.push(request)
      if (pending.length > PENDING_NAVIGATION_LIMIT) pending.shift()
      broadcastToWindows('app:main-window-navigation-requested', null)
      try {
        revealMainWindow()
      } catch (error) {
        const index = pending.lastIndexOf(request)
        if (added && index !== -1) pending.splice(index, 1)
        throw error
      }
    },
    take: () => {
      for (let next = pending.shift(); next !== undefined; next = pending.shift()) {
        if (!stale(next)) return next
      }
      return null
    },
  }
}
