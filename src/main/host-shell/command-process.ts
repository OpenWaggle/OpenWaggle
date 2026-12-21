import type { CancellableShellEvent, Unsubscribe } from '../ports/desktop-shell/shell-events'
import { hasFunctions, hostShellSlot } from './host-shell-slot'

/**
 * The process an `openwaggle` command runs in. The desktop app's binary binds Electron's
 * (`host-shell-electron.ts`): the profile is placed before Chromium opens it, a command waits for
 * Electron to be ready, and a quit signal arrives as Electron's before-quit. The standalone build's
 * Node entry binds `nodeCommandProcess` (`adapters/node-host/node-command-process.ts`), which has
 * no Chromium to wait for (ADR 0095).
 */
export interface CommandProcessShape {
  /** Places this process's profile, then resolves once a command may run; rejects when it cannot. */
  readonly ready: () => Promise<void>
  /** Ends the process at once with `code`; flush the command's output first. */
  readonly exit: (code: number) => void
  /**
   * A quit the process was asked for: Ctrl-C, SIGTERM, a closed terminal. A listener that calls
   * `preventDefault()` keeps the process running, to end the command its own way.
   */
  readonly onQuitRequest: (listener: (event: CancellableShellEvent) => void) => Unsubscribe
  /** Whether a desktop app runs on this profile now, which owns its Session Host while open. */
  readonly desktopAppRunning: () => Promise<boolean>
}

const slot = hostShellSlot(
  'command process',
  hasFunctions<CommandProcessShape>('ready', 'exit', 'onQuitRequest', 'desktopAppRunning'),
)

export const bindCommandProcess = slot.bind

export const commandProcess: CommandProcessShape = {
  ready: () => slot.current().ready(),
  exit: (code) => slot.current().exit(code),
  onQuitRequest: (listener) => slot.current().onQuitRequest(listener),
  desktopAppRunning: () => slot.current().desktopAppRunning(),
}
