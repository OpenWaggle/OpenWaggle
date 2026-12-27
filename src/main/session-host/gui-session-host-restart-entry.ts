/**
 * Where the window reaches its stale Session Host check and Restart Session Host (ADR 0109). The
 * service and the restart it runs load on first use, never on the window's way up.
 */
import { getFocusedRendererWindow, showMessageBox } from '../desktop-ui'
import { createLogger } from '../logger'
import type { DesktopWindow } from '../ports/desktop-shell/desktop-windows'
import { staleSessionHostState } from './gui-stale-session-host-state'

const logger = createLogger('session-host/restart')

const loadRestart = () => import('./gui-session-host-restart')

/** Checks whether the Host the window attached to is stale; returns at once and never throws. */
export function checkStaleSessionHost() {
  void loadRestart()
    .then(({ guiSessionHostRestart }) => guiSessionHostRestart.check())
    .catch((error: unknown) => {
      logger.warn('Could not check whether the Session Host is stale', {
        error: error instanceof Error ? error.message : String(error),
      })
    })
}

/** Restart Session Host, asked on `askedBy` or with no window; settles when the restart ends. */
export async function restartSessionHostFromWindow(askedBy: DesktopWindow | null) {
  const { guiSessionHostRestart } = await loadRestart()
  await guiSessionHostRestart.restart(askedBy)
}

/**
 * The macOS app menu's Restart Session Host…, which works with any window state. A failure is said
 * in a message box: unlike the banner and Settings, the menu has no place to show it.
 */
export function restartSessionHostFromMenu() {
  const askedBy = getFocusedRendererWindow()
  void restartSessionHostFromWindow(askedBy)
    .then(async () => {
      const { restart } = staleSessionHostState()
      if (restart.state !== 'failed') return
      await showMessageBox(askedBy, {
        type: 'warning',
        message: 'The Session Host could not be restarted.',
        detail: restart.message,
      })
    })
    .catch((error: unknown) => {
      logger.warn('Restart Session Host from the app menu failed', {
        error: error instanceof Error ? error.message : String(error),
      })
    })
}
