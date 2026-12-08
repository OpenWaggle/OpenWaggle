import type { TerminalAttachResult } from '@shared/types/terminal'
import type { Terminal } from '@xterm/xterm'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { useTerminalStore } from '../state/terminal-store'
import { attachTerminalInputClient } from './terminal-input-attachment'
import type { TerminalInputClient } from './terminal-input-dispatch-types'
import type { TerminalLaunchEnvironment } from './terminal-launch-environment'
import { terminalPtyDimensions } from './terminal-pty-dimensions'
import { resetTerminalOutput } from './write-terminal-output'

interface TerminalPaneOpenOptions {
  readonly ownerKey: string
  readonly terminalId: string
  readonly cwd: string
  readonly launchEnv: TerminalLaunchEnvironment | undefined
  readonly terminal: Terminal
  readonly inputClient: TerminalInputClient
  readonly isDisposed: () => boolean
  /** Forgets the output in flight, before a reattach redraws the pane. */
  readonly resetOutput: () => void
  readonly applySnapshot: (snapshot: TerminalAttachResult) => void
  readonly setAttached: (attached: boolean) => void
  readonly synchronizeGeometry: () => void
  readonly clearSelection: () => void
  readonly onCwdMissing: () => void
  readonly onError: (message: string) => void
  /** A reattach found the shell running: an earlier error or exit no longer describes the pane. */
  readonly onReattached: () => void
  /** The terminal the pane opened has no running shell. */
  readonly onEnded: () => void
}

/**
 * Opens a pane's terminal and draws it from the attach snapshot. Reattaching does it again after
 * the desktop app reconnected to the Session Host, which dropped the pane's attachment with the
 * old connection (ADR 0079). The newest open wins.
 */
export function createTerminalPaneOpener(options: TerminalPaneOpenOptions) {
  const { ownerKey, terminalId, terminal, inputClient } = options
  let openVersion = 0
  // Whether the pane shows the error of a failed open and has drawn no terminal since. An open
  // superseded before it answered shows nothing, so it does not count.
  let showsFailedOpen = false
  return (reattaching: boolean) => {
    openVersion += 1
    const version = openVersion
    const current = () => !options.isDisposed() && version === openVersion
    if (reattaching) {
      options.setAttached(false)
      options.resetOutput()
    }
    const opening = api.openTerminal({
      ownerKey,
      terminalId,
      cwd: options.cwd,
      ...terminalPtyDimensions(terminal),
      ...(options.launchEnv ? { env: options.launchEnv } : {}),
      inputGeneration: inputClient.generation,
      // A reattach finds the shell that ran, or learns it ended; it never starts one.
      ...(reattaching ? { attachOnly: true } : {}),
    })
    inputClient.markOpening()
    void opening
      .then((snapshot: TerminalAttachResult) => {
        if (!current()) return
        if (reattaching && showsFailedOpen && !snapshot.running) {
          // The pane shows a failed open, not a shell, so there is no exit to show: it keeps
          // that error and its Retry.
          inputClient.markUnavailable()
          return
        }
        showsFailedOpen = false
        if (reattaching) {
          resetTerminalOutput(terminal)
          options.clearSelection()
        }
        options.applySnapshot(snapshot)
        if (snapshot.cwdMissing === true) {
          inputClient.markUnavailable()
          options.onCwdMissing()
          return
        }
        options.setAttached(true)
        options.synchronizeGeometry()
        if (snapshot.running) {
          attachTerminalInputClient(inputClient, snapshot)
          if (reattaching) options.onReattached()
          return
        }
        inputClient.markUnavailable()
        options.onEnded()
        useTerminalStore.getState().applyRuntimeEvent(ownerKey, terminalId, {
          type: 'exited',
          exitCode: snapshot.exitCode ?? 0,
        })
      })
      .catch((error: unknown) => {
        if (!current()) return
        showsFailedOpen = true
        inputClient.markUnavailable()
        options.onError(ipcFailureMessage(error, 'Failed to open terminal.'))
      })
  }
}
