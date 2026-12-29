/**
 * One Git child on the platform's child process spawner (ADR 0089), under the supervision of
 * `git-process-tree.ts`: started in this process's group (`child-process-run.ts` says why), its
 * standard error kept, its standard output kept or handed to a reader, and its end awaited. The
 * supervision stops it with its tree for a limit or a cancel, and releases its output a second
 * after it exited, so a process a hook left holding the pipes cannot hold the call.
 */
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import type { PlatformError } from 'effect/PlatformError'
import * as Stream from 'effect/Stream'
import * as ChildProcess from 'effect/process/ChildProcess'
import { ChildProcessSpawner, type ExitStatus } from 'effect/process/ChildProcessSpawner'
import { ChildOutput, childInput, collectOutput, type MaxBufferExceeded } from './child-process-run'
import type { GitChildStop, GitChildSupervision, SupervisedChild } from './git-process-tree'

export interface SupervisedGitRun {
  readonly cwd: string
  readonly args: readonly string[]
  /** Git's whole environment, from `gitChildEnvironment`. */
  readonly env: Readonly<Record<string, string | undefined>>
  readonly input?: string
  /** Bytes kept of standard output, when it is kept, and of standard error. */
  readonly maxBuffer: number
  /** What happens once standard error passed `maxBuffer`: Git is stopped, or the rest is dropped. */
  readonly stderrPastLimit?: 'stop' | 'drop'
  /** Reads standard output as it arrives; without it the output is kept up to `maxBuffer`. */
  readonly readStdout?: (
    stdout: Stream.Stream<Uint8Array, PlatformError>,
  ) => Effect.Effect<void, PlatformError>
  /** Optional observer for live standard error text chunks (e.g. `git worktree add --progress`, `git clone --progress`). */
  readonly onStderrChunk?: (chunk: string) => void
  readonly supervise: (child: SupervisedChild) => GitChildSupervision
}

export interface GitChildEnd {
  /** What standard output held when it was kept; empty when a reader took it. */
  readonly stdout: string
  readonly stderr: string
  /** How Git ended; null when it could not start or was stopped for its output. */
  readonly exit: ExitStatus | null
  /** Why Git could not start, or its pipes failed; null when neither happened. */
  readonly error: PlatformError | null
  readonly maxBufferExceeded: boolean
  readonly stoppedBy: GitChildStop | null
}

type OutputEnd = 'read' | 'released' | MaxBufferExceeded | PlatformError

/** Settles the output once it was read, or released by the supervision, or failed. */
function readOutput(
  reading: Effect.Effect<void, MaxBufferExceeded | PlatformError>,
  released: Deferred.Deferred<void>,
) {
  const ended: OutputEnd = 'read'
  const read = reading.pipe(
    Effect.as(ended),
    Effect.catch((failure) => Effect.succeed<OutputEnd>(failure)),
  )
  return Effect.raceFirst(read, Effect.as(Deferred.await(released), 'released' as const))
}

const exitOf = (status: Exit.Exit<ExitStatus, PlatformError>) =>
  Exit.isSuccess(status) ? status.value : null

/** Drains stderr past `maxBuffer` while capping retained bytes and streaming decoded chunks. */
function drainStderrPastLimit(
  stream: Stream.Stream<Uint8Array, PlatformError>,
  output: ChildOutput,
  onChunk?: (text: string) => void,
) {
  const chunkDecoder = onChunk ? new TextDecoder('utf-8', { ignoreBOM: true }) : null
  return Stream.runForEachArray(stream, (chunks) => {
    for (const chunk of chunks) {
      output.add(chunk)
      if (chunkDecoder && onChunk) {
        const text = chunkDecoder.decode(chunk, { stream: true })
        if (text.length > 0) onChunk(text)
      }
    }
    return Effect.void
  }).pipe(
    Effect.tap(() =>
      Effect.sync(() => {
        if (chunkDecoder && onChunk) {
          const trailing = chunkDecoder.decode()
          if (trailing.length > 0) onChunk(trailing)
        }
      }),
    ),
  )
}

/** Runs Git to its end under `run.supervise`; never fails. */
export function runSupervisedGit(run: SupervisedGitRun) {
  const stdout = new ChildOutput(run.maxBuffer)
  const stderr = new ChildOutput(run.maxBuffer)
  const supervised = Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner
    const handle = yield* spawner.spawn(
      ChildProcess.make('git', run.args, {
        cwd: run.cwd,
        env: run.env,
        detached: false,
        stdin: childInput(run.input),
      }),
    )
    const released = Deferred.makeUnsafe<void>()
    const exitListeners: (() => void)[] = []
    let exited = false
    const child: SupervisedChild = {
      pid: handle.pid,
      onExit: (listener) => {
        if (exited) listener()
        else exitListeners.push(listener)
      },
      destroyOutput: () => {
        Deferred.doneUnsafe(released, Exit.void)
      },
    }
    const exit = yield* handle.exitStatus.pipe(
      Effect.exit,
      Effect.tap(() =>
        Effect.sync(() => {
          exited = true
          for (const listener of exitListeners.splice(0)) listener()
        }),
      ),
      Effect.forkScoped,
    )
    const supervision = yield* Effect.acquireRelease(
      Effect.sync(() => run.supervise(child)),
      (started) => Effect.sync(() => started.dispose()),
    )
    const stderrReading =
      run.stderrPastLimit === 'drop'
        ? drainStderrPastLimit(handle.stderr, stderr, run.onStderrChunk)
        : collectOutput(handle.stderr, stderr, run.onStderrChunk)
    const outputEnd = yield* readOutput(
      Effect.all(
        [run.readStdout?.(handle.stdout) ?? collectOutput(handle.stdout, stdout), stderrReading],
        { concurrency: 'unbounded', discard: true },
      ),
      released,
    )
    const failed = typeof outputEnd === 'object'
    // Git is stopped for output past its limit, or pipes that failed; otherwise it ends itself.
    if (failed) yield* Effect.ignore(handle.kill())
    const status = exitOf(yield* Fiber.join(exit))
    // A lock the caller holds is released only after a stopped child's processes are gone.
    yield* Effect.promise(() => supervision.gone())
    const end: GitChildEnd = {
      stdout: stdout.text(),
      stderr: stderr.text(),
      exit: failed ? null : status,
      error: failed && outputEnd._tag === 'PlatformError' ? outputEnd : null,
      maxBufferExceeded: failed && outputEnd._tag === 'MaxBufferExceeded',
      stoppedBy: supervision.stoppedBy(),
    }
    return end
  })
  return Effect.scoped(supervised).pipe(
    Effect.catchTag('PlatformError', (error) =>
      Effect.succeed<GitChildEnd>({
        stdout: '',
        stderr: '',
        exit: null,
        error,
        maxBufferExceeded: false,
        stoppedBy: null,
      }),
    ),
  )
}
