import * as Cause from 'effect/Cause'
import * as Context from 'effect/Context'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import type * as ChildProcess from 'effect/process/ChildProcess'
import {
  ChildProcessSpawner,
  ExitCode,
  type ExitStatus,
  make as makeSpawner,
  makeHandle,
  ProcessId,
} from 'effect/process/ChildProcessSpawner'
import type { PlatformError } from 'effect/PlatformError'
import * as Queue from 'effect/Queue'
import * as Sink from 'effect/Sink'
import * as Stream from 'effect/Stream'
import { vi } from 'vitest'
import { installPlatformServices } from '../platform/platform-services'
import {
  nodePlatformServices as nodeServices,
  restoreNodePlatformServices,
} from './platform-file-system'

const FAKE_PID = 4242

/**
 * A child process a test drives by hand, handed out by {@link installScriptedSpawner} in the order
 * the test made them: it writes the child's output, ends it, and reads what was written to it.
 */
export interface ScriptedChild {
  /** Resolves with the command once the code under test spawned this child. */
  readonly spawned: Promise<ChildProcess.StandardCommand>
  readonly stdout: (data: string | Uint8Array) => void
  readonly stderr: (data: string | Uint8Array) => void
  /** Ends both output streams and settles the exit status. */
  readonly exit: (code: number | null, signal?: ChildProcess.Signal) => void
  readonly kill: ReturnType<typeof vi.fn>
  /** What the code under test wrote on standard input so far. */
  readonly stdin: () => string
  readonly stdinEnded: () => boolean
  /** Fails the child's output stream, as a broken pipe does. */
  readonly failOutput: (stream: 'stdout' | 'stderr', error: PlatformError) => void
}

export interface ScriptedChildOptions {
  /** The spawn fails with this, and no child runs. */
  readonly failSpawn?: PlatformError
  /** Writing to the child's standard input fails with this. */
  readonly failInput?: PlatformError
}

function bytes(data: string | Uint8Array) {
  return typeof data === 'string' ? new TextEncoder().encode(data) : data
}

function scriptedChild(options: ScriptedChildOptions) {
  const stdoutQueue = Effect.runSync(Queue.unbounded<Uint8Array, PlatformError | Cause.Done>())
  const stderrQueue = Effect.runSync(Queue.unbounded<Uint8Array, PlatformError | Cause.Done>())
  const status = Deferred.makeUnsafe<ExitStatus>()
  const decoder = new TextDecoder()
  let input = ''
  let inputEnded = false
  let markSpawned: (command: ChildProcess.StandardCommand) => void = () => undefined
  const spawned = new Promise<ChildProcess.StandardCommand>((resolve) => {
    markSpawned = resolve
  })
  const kill = vi.fn(() => Effect.void)
  const child: ScriptedChild = {
    spawned,
    stdout: (data) => void Queue.offerUnsafe(stdoutQueue, bytes(data)),
    stderr: (data) => void Queue.offerUnsafe(stderrQueue, bytes(data)),
    exit: (code, signal) => {
      Queue.endUnsafe(stdoutQueue)
      Queue.endUnsafe(stderrQueue)
      Deferred.doneUnsafe(
        status,
        Effect.succeed<ExitStatus>(
          signal === undefined
            ? { _tag: 'Exited', code: ExitCode(code ?? 1) }
            : { _tag: 'Signaled', signal },
        ),
      )
    },
    kill,
    stdin: () => input,
    stdinEnded: () => inputEnded,
    failOutput: (stream, error) =>
      void Queue.failCauseUnsafe(
        stream === 'stdout' ? stdoutQueue : stderrQueue,
        Cause.fail(error),
      ),
  }
  const handle = makeHandle({
    pid: ProcessId(FAKE_PID),
    exitCode: Deferred.await(status).pipe(
      Effect.map((exit) => (exit._tag === 'Exited' ? exit.code : ExitCode(1))),
    ),
    exitStatus: Deferred.await(status),
    isRunning: Effect.sync(() => !Deferred.isDoneUnsafe(status)),
    kill,
    stdin: Sink.reduceEffect(
      () => 0,
      (bytes: number, chunk: Uint8Array) =>
        options.failInput
          ? Effect.fail(options.failInput)
          : Effect.sync(() => {
              input += decoder.decode(chunk, { stream: true })
              return bytes + chunk.byteLength
            }),
    ).pipe(
      Sink.ensuring(Effect.sync(() => (inputEnded = true))),
      Sink.map(() => undefined),
    ),
    stdout: Stream.fromQueue(stdoutQueue),
    stderr: Stream.fromQueue(stderrQueue),
    all: Stream.merge(Stream.fromQueue(stdoutQueue), Stream.fromQueue(stderrQueue)),
    getInputFd: () => Sink.drain,
    getOutputFd: () => Stream.empty,
    unref: Effect.succeed(Effect.void),
  })
  return {
    child,
    spawn: (command: ChildProcess.StandardCommand) => {
      markSpawned(command)
      return options.failSpawn ? Effect.fail(options.failSpawn) : Effect.succeed(handle)
    },
  }
}

/**
 * Installs Node's platform services with a spawner that hands out scripted children; `restore`
 * puts Node's own spawner back. A spawn with no child prepared fails the test's code.
 */
export function installScriptedSpawner() {
  const prepared: ReturnType<typeof scriptedChild>[] = []
  const spawner = makeSpawner((command) => {
    const next = prepared.shift()
    if (!next) return Effect.die(new Error('No scripted child process was prepared.'))
    if (command._tag !== 'StandardCommand') {
      return Effect.die(new Error('Scripted children run standard commands only.'))
    }
    return next.spawn(command)
  })
  installPlatformServices(Context.add(nodeServices(), ChildProcessSpawner, spawner))
  return {
    /** The next child the code under test spawns. */
    prepare: (options: ScriptedChildOptions = {}) => {
      const next = scriptedChild(options)
      prepared.push(next)
      return next.child
    },
    restore: restoreNodePlatformServices,
  }
}
