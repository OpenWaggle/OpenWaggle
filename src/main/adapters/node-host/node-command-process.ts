import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import type { CommandProcessShape } from '../../host-shell/command-process'
import type { CancellableShellEvent } from '../../ports/desktop-shell/shell-events'
import { runPlatformEffect } from '../../platform/platform-services'
import { configureSessionScratchNamespace } from '../../utils/session-scratch-directory'
import { desktopAppHoldsSingleton } from './node-desktop-instance-lock'

/** The signals that ask a command to quit: Ctrl-C, a service manager's stop, a closed terminal. */
const QUIT_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const
type QuitSignal = (typeof QUIT_SIGNALS)[number]
/** A process a signal ends exits with 128 plus the signal's number, as Node's default does. */
const SIGNAL_EXIT_BASE = 128
const SIGNAL_NUMBERS: Readonly<Record<QuitSignal, number>> = { SIGHUP: 1, SIGINT: 2, SIGTERM: 15 }

/** What the command process uses of `process`, so a test can pass its own. */
export interface NodeCommandProcessTarget {
  on(event: QuitSignal, listener: () => void): unknown
  off(event: QuitSignal, listener: () => void): unknown
  exit(code: number): void
}

export interface NodeCommandProcessInput {
  /** The Host state root this build's commands use, `appPaths.userData()`. */
  readonly stateRoot: string
  readonly platform: NodeJS.Platform
  readonly hostname: string
  readonly isProcessAlive: (pid: number) => boolean
  readonly target: NodeCommandProcessTarget
}

/**
 * The process an `openwaggle` command runs in on the standalone build's Node (ADR 0095). With no
 * Chromium, a command may run once its state root exists; a quit signal asks the command's
 * listeners, as Electron's before-quit does, and ends the process with Node's signal code when none
 * keeps it running. With no listener, Node's default action ends it. A desktop app on the same
 * profile is the one whose Chromium singleton lock is held.
 */
export function makeNodeCommandProcess(input: NodeCommandProcessInput) {
  const listeners = new Set<(event: CancellableShellEvent) => void>()
  const onSignal = (signal: QuitSignal) => () => {
    let prevented = false
    const event: CancellableShellEvent = {
      preventDefault: () => {
        prevented = true
      },
    }
    for (const listener of [...listeners]) listener(event)
    if (!prevented) input.target.exit(SIGNAL_EXIT_BASE + SIGNAL_NUMBERS[signal])
  }
  const handlers = QUIT_SIGNALS.map((signal) => [signal, onSignal(signal)] as const)

  const shape: CommandProcessShape = {
    ready: () =>
      runPlatformEffect(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem
          yield* fs.makeDirectory(input.stateRoot, { recursive: true })
          configureSessionScratchNamespace(input.stateRoot)
        }),
      ),
    exit: (code) => input.target.exit(code),
    onQuitRequest: (listener) => {
      if (listeners.size === 0) {
        for (const [signal, handler] of handlers) input.target.on(signal, handler)
      }
      listeners.add(listener)
      return () => {
        if (!listeners.delete(listener) || listeners.size > 0) return
        for (const [signal, handler] of handlers) input.target.off(signal, handler)
      }
    },
    desktopAppRunning: () => runPlatformEffect(desktopAppHoldsSingleton(input)),
  }
  return shape
}
