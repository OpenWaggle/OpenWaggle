/**
 * Runs a program to its end on the platform's child process spawner (ADR 0089) and keeps what it
 * printed, as `execFile` did: Git, `ps`, `taskkill`, `ssh -G`, `gh` and `glab`.
 *
 * Each child is started with `detached: false`, in the process group of this process as
 * `execFile` started it. Effect's default on POSIX puts a child in a group of its own and signals
 * that whole group when the run's scope closes, even after the child exited on its own: the
 * credential cache daemon or the fsmonitor daemon a Git command starts in its group would be
 * killed after every command. A run that has to stop a whole tree, Git's, does it itself
 * (`git-process-tree.ts`).
 */
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import type { PlatformError } from 'effect/PlatformError'
import * as Option from 'effect/Option'
import * as Stream from 'effect/Stream'
import * as ChildProcess from 'effect/process/ChildProcess'
import { ChildProcessSpawner, type ExitStatus } from 'effect/process/ChildProcessSpawner'
import { runPlatformEffect } from '../../platform/platform-services.ts'

/** How long a child stopped for its limit gets after SIGTERM before it is killed. */
const FORCE_KILL_AFTER_MS = 2_000

/** One output pipe's text, kept up to `limit` bytes; a byte order mark at its start is kept. */
export class ChildOutput {
  private readonly decoder = new TextDecoder('utf-8', { ignoreBOM: true })
  private kept = ''
  private bytes = 0
  private ended = false
  exceeded = false
  private readonly limit: number

  constructor(limit: number) {
    this.limit = limit
  }

  /** Keeps `chunk`, or the part of it within the limit; false once the limit is passed. */
  add(chunk: Uint8Array) {
    if (this.exceeded) return false
    const room = this.limit - this.bytes
    if (chunk.byteLength > room) {
      this.kept += this.decoder.decode(chunk.subarray(0, room), { stream: true })
      this.bytes = this.limit
      this.exceeded = true
      return false
    }
    this.kept += this.decoder.decode(chunk, { stream: true })
    this.bytes += chunk.byteLength
    return true
  }

  /** The text kept so far, with a character cut at the end decoded as a replacement. */
  text() {
    if (!this.ended) {
      this.kept += this.decoder.decode()
      this.ended = true
    }
    return this.kept
  }
}

export class MaxBufferExceeded extends Data.TaggedError('MaxBufferExceeded') {}

/** Reads `stream` into `output`; fails once the output passes its limit. */
export function collectOutput(
  stream: Stream.Stream<Uint8Array, PlatformError>,
  output: ChildOutput,
  onChunk?: (text: string) => void,
) {
  const chunkDecoder = onChunk ? new TextDecoder('utf-8', { ignoreBOM: true }) : null
  return Stream.runForEachArray(stream, (chunks) => {
    for (const chunk of chunks) {
      if (!output.add(chunk)) return Effect.fail(new MaxBufferExceeded())
      if (chunkDecoder && onChunk) {
        const text = chunkDecoder.decode(chunk, { stream: true })
        if (text.length > 0) onChunk(text)
      }
    }
    return Effect.void
  })
}

/** The standard input of a child: `input` written whole, then closed; none without it. */
export function childInput(input: string | undefined) {
  return input === undefined ? 'ignore' : Stream.make(new TextEncoder().encode(input))
}

export interface ChildRunOptions {
  readonly cwd?: string
  /**
   * The child's whole environment, from the env helpers; nothing of this process's is added to it.
   * Without it the child inherits this process's environment, as a system tool such as `ps` does.
   */
  readonly env?: Readonly<Record<string, string | undefined>>
  /** Exact text written to the child's standard input, which is then closed. */
  readonly input?: string
  /** Bytes kept of each of stdout and stderr; past it the child is stopped. */
  readonly maxBuffer?: number
  /** Stops the child, SIGTERM then SIGKILL 2 s later, once it ran this long. */
  readonly timeoutMs?: number
  /** Stops the child cleanly when aborted. */
  readonly signal?: AbortSignal
}

export interface ChildRunResult {
  readonly stdout: string
  readonly stderr: string
  /** How the child ended; null when it never started or was stopped for a limit. */
  readonly exit: ExitStatus | null
  /**
   * Why it could not run: a missing program or working folder, a refused permission, a pipe that
   * failed. Null when it ran.
   */
  readonly error: PlatformError | null
  readonly timedOut: boolean
  readonly maxBufferExceeded: boolean
}

function awaitAbortSignal(signal: AbortSignal) {
  return Effect.callback<Option.Option<ExitStatus>>((resume) => {
    if (signal.aborted) {
      resume(Effect.succeed(Option.none()))
      return
    }
    const onAbort = () => resume(Effect.succeed(Option.none()))
    signal.addEventListener('abort', onAbort, { once: true })
    return Effect.sync(() => signal.removeEventListener('abort', onAbort))
  })
}

/** Runs `command` with `args` to its end, or to its limit; never fails. */
export function runChild(command: string, args: readonly string[], options: ChildRunOptions) {
  if (options.signal?.aborted) {
    return Effect.succeed({
      stdout: '',
      stderr: '',
      exit: null,
      error: null,
      timedOut: false,
      maxBufferExceeded: false,
    } satisfies ChildRunResult)
  }
  const stdout = new ChildOutput(options.maxBuffer ?? Number.POSITIVE_INFINITY)
  const stderr = new ChildOutput(options.maxBuffer ?? Number.POSITIVE_INFINITY)
  const run = Effect.scoped(
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner
      const handle = yield* spawner.spawn(
        ChildProcess.make(command, args, {
          ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
          ...(options.env === undefined ? {} : { env: options.env }),
          detached: false,
          windowsHide: true,
          stdin: childInput(options.input),
          forceKillAfter: FORCE_KILL_AFTER_MS,
        }),
      )
      yield* Effect.all(
        [collectOutput(handle.stdout, stdout), collectOutput(handle.stderr, stderr)],
        {
          concurrency: 'unbounded',
          discard: true,
        },
      )
      return yield* handle.exitStatus
    }),
  )
  const timed =
    options.timeoutMs === undefined
      ? Effect.map(run, Option.some)
      : Effect.timeoutOption(run, options.timeoutMs)
  const bounded = options.signal ? Effect.raceFirst(timed, awaitAbortSignal(options.signal)) : timed
  return bounded.pipe(
    Effect.map((exit) => ({
      exit: Option.getOrNull(exit),
      error: null,
      timedOut: Option.isNone(exit) && !options.signal?.aborted,
      maxBufferExceeded: false,
    })),
    Effect.catchTag('MaxBufferExceeded', () =>
      Effect.succeed({ exit: null, error: null, timedOut: false, maxBufferExceeded: true }),
    ),
    Effect.catchTag('PlatformError', (error) =>
      Effect.succeed({ exit: null, error, timedOut: false, maxBufferExceeded: false }),
    ),
    Effect.map((ended) => {
      const result: ChildRunResult = { stdout: stdout.text(), stderr: stderr.text(), ...ended }
      return result
    }),
  )
}

/** `runChild` from Promise code. */
export function runChildProcess(
  command: string,
  args: readonly string[],
  options: ChildRunOptions,
) {
  return runPlatformEffect(runChild(command, args, options))
}

/** Whether the child ran and exited with code 0. */
export function exitedCleanly(result: ChildRunResult) {
  return result.exit?._tag === 'Exited' && result.exit.code === 0
}
