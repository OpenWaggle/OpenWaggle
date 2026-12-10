import type { TerminalAttachResult } from '@shared/types/terminal'
import type { Terminal } from '@xterm/xterm'
import { api } from '@/shared/lib/ipc'
import { attachTerminalInputClient } from './terminal-input-attachment'
import type { TerminalInputClient } from './terminal-input-dispatch-types'
import type { TerminalLaunchEnvironment } from './terminal-launch-environment'
import type { TerminalRestartOptions } from './terminal-pane-actions'
import { resetTerminalOutput } from './write-terminal-output'

interface TerminalPaneRestartOptions {
  readonly ownerKey: string
  readonly terminalId: string
  readonly cwd: string
  readonly launchEnv: TerminalLaunchEnvironment | undefined
  readonly terminal: Terminal
  readonly inputClient: TerminalInputClient
  readonly dimensions: () => { readonly cols: number; readonly rows: number }
  readonly isDisposed: () => boolean
  readonly isAttached: () => boolean
  readonly setAttached: (attached: boolean) => void
  /** Forgets the output in flight; the returned function restores it after a failed restart. */
  readonly resetOutput: () => () => void
  readonly applySnapshot: (snapshot: TerminalAttachResult) => void
  readonly synchronizeGeometry: () => void
  readonly clearSelection: () => void
  readonly onCwdMissing: () => void
  /** The new shell runs: an earlier error, stop or exit no longer describes the pane. */
  readonly onRunning: () => void
}

/** Starts a pane's shell again, in its folder or a new one, and draws the new shell. */
export function createTerminalPaneRestarter(options: TerminalPaneRestartOptions) {
  const { ownerKey, terminalId, terminal, inputClient } = options
  return async (next: TerminalRestartOptions = {}) => {
    const launchEnv = next.launchEnv ?? options.launchEnv
    const wasAttached = options.isAttached()
    options.setAttached(false)
    const rollbackOutput = options.resetOutput()
    const rollbackInput = inputClient.markOpening()
    let snapshot: TerminalAttachResult
    try {
      snapshot = await api.restartTerminal({
        ownerKey,
        terminalId,
        cwd: next.cwd ?? options.cwd,
        ...options.dimensions(),
        ...(launchEnv ? { env: launchEnv } : {}),
        inputGeneration: inputClient.generation,
      })
    } catch (error) {
      if (options.isDisposed()) throw error
      rollbackInput()
      options.setAttached(wasAttached)
      if (wasAttached) options.synchronizeGeometry()
      rollbackOutput()
      throw error
    }
    if (options.isDisposed()) return
    resetTerminalOutput(terminal)
    options.clearSelection()
    options.applySnapshot(snapshot)
    if (snapshot.cwdMissing === true) {
      inputClient.markUnavailable()
      options.onCwdMissing()
      return
    }
    if (!snapshot.running) {
      inputClient.markUnavailable()
      return
    }
    options.onRunning()
    options.setAttached(true)
    options.synchronizeGeometry()
    attachTerminalInputClient(inputClient, snapshot)
    terminal.focus()
  }
}
