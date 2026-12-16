/**
 * A child process spawner for the terminal's process probes (`ps`, `pgrep`, `lsof`), installed
 * beside Node's other platform services (ADR 0083). Each probe gets the output the test answers,
 * or hangs until its run is interrupted, which the double records as a kill.
 */
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import {
  ChildProcessSpawner,
  ExitCode,
  make as makeSpawner,
} from 'effect/process/ChildProcessSpawner'
import * as Stream from 'effect/Stream'
import { installPlatformServices } from '../../../platform/platform-services'
import { fakeChildHandle } from '../../../test-support/platform-doubles'
import { nodePlatformServices } from '../../../test-support/platform-file-system'

const PROBE_PID = 61_000

export interface ProbeCall {
  readonly command: string
  readonly args: readonly string[]
  /** Set once the run that spawned the probe let go of it before it exited. */
  interrupted: boolean
}

/** The probe's standard output and exit code, or `hang` to keep it running. */
export type ProbeAnswer = { readonly stdout: string; readonly code?: number } | 'hang'

export function installProbeSpawner(answer: (call: ProbeCall) => ProbeAnswer) {
  const calls: ProbeCall[] = []
  const spawner = makeSpawner((command) =>
    Effect.gen(function* () {
      if (command._tag !== 'StandardCommand') return yield* Effect.die('not a single command')
      const call: ProbeCall = {
        command: command.command,
        args: command.args.map(String),
        interrupted: false,
      }
      calls.push(call)
      const answered = answer(call)
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          if (answered === 'hang') call.interrupted = true
        }),
      )
      return answered === 'hang'
        ? fakeChildHandle({ pid: PROBE_PID, status: 'running', stdout: Stream.never })
        : fakeChildHandle({
            pid: PROBE_PID,
            status: { _tag: 'Exited', code: ExitCode(answered.code ?? 0) },
            stdout: Stream.make(new TextEncoder().encode(answered.stdout)),
          })
    }),
  )
  installPlatformServices(Context.add(nodePlatformServices(), ChildProcessSpawner, spawner))
  return calls
}
