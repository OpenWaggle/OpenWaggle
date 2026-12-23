/*
 * While `openwaggle update` has moved `current` to a version it has not yet seen answer, an
 * interruption would leave the Host on that unchecked version: the next `--check` would call it up
 * to date and `--version` would refuse to go back. The likeliest one is an SSH session dropping
 * during an update run over SSH, which sends SIGHUP. So from just before the swap until the health
 * verdict or the rollback finishes, the command holds SIGHUP, SIGINT and SIGTERM: it says it is
 * finishing first and carries on. Writes to a terminal that has gone fail then, so the window also
 * ignores output stream errors. The pending-update marker covers what no handler can catch.
 */

const HELD_SIGNALS = ['SIGHUP', 'SIGINT', 'SIGTERM'] as const

type HeldSignal = (typeof HELD_SIGNALS)[number]

/** Where the signals arrive: `process`, or a fake in tests. */
export interface InterruptionSource {
  readonly on: (signal: HeldSignal, listener: (signal: NodeJS.Signals) => void) => unknown
  readonly off: (signal: HeldSignal, listener: (signal: NodeJS.Signals) => void) => unknown
}

/** An output stream whose `error` events the window ignores. */
export interface HeldOutput {
  readonly on: (event: 'error', listener: () => void) => unknown
  readonly off: (event: 'error', listener: () => void) => unknown
}

/** An active hold; `release` restores the default handling. */
export interface InterruptionHold {
  readonly release: () => void
}

/** Holds the signals and output errors until `release`, telling the user once per signal. */
export function holdInterruptions(input: {
  readonly signals: InterruptionSource
  readonly outputs: readonly HeldOutput[]
  readonly notice: (signal: NodeJS.Signals) => void
}) {
  const onSignal = (signal: NodeJS.Signals) => {
    try {
      input.notice(signal)
    } catch {
      // The terminal may be gone; the update carries on regardless.
    }
  }
  const ignoreOutputError = () => undefined
  for (const signal of HELD_SIGNALS) input.signals.on(signal, onSignal)
  for (const output of input.outputs) output.on('error', ignoreOutputError)
  let released = false
  const hold: InterruptionHold = {
    release: () => {
      if (released) return
      released = true
      for (const signal of HELD_SIGNALS) input.signals.off(signal, onSignal)
      for (const output of input.outputs) output.off('error', ignoreOutputError)
    },
  }
  return hold
}

/** The hold on this process's own signals and standard output streams. */
export function holdProcessInterruptions(writeStderr: (text: string) => void) {
  return holdInterruptions({
    signals: process,
    outputs: [process.stdout, process.stderr],
    notice: (signal) =>
      writeStderr(
        `Received ${signal}. Finishing the update first, so the Session Host is not left on a version that has not answered yet…\n`,
      ),
  })
}
