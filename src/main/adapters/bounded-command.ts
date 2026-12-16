/**
 * A command run to its end on the platform's child process spawner (ADR 0083), with what it
 * printed and a bound on its time and output, as `execFile`'s `timeout` and `maxBuffer` bounded
 * it: an extension's build command, Docker for an MCP OCI image, a package runner's probe.
 *
 * The child leads its own process group on POSIX (Effect's default), and closing the run's scope
 * signals that group, SIGTERM then SIGKILL: a command stopped for a bound takes what it started
 * with it, and on Windows `taskkill /T` stops its tree.
 */
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import type { PlatformError } from 'effect/PlatformError'
import * as Stream from 'effect/Stream'
import type * as ChildProcess from 'effect/process/ChildProcess'
import { ChildProcessSpawner, type ExitStatus } from 'effect/process/ChildProcessSpawner'

/** How a bounded command ended. */
export type BoundedCommandEnd =
  | ExitStatus
  | { readonly _tag: 'TimedOut' }
  | { readonly _tag: 'OutputExceeded' }
  /** It never ran, or a pipe failed: a missing program or working folder, a refused permission. */
  | { readonly _tag: 'Failed'; readonly error: PlatformError }

export interface BoundedCommandResult {
  readonly stdout: string
  readonly stderr: string
  readonly end: BoundedCommandEnd
}

/**
 * What one output keeps: the first `limit` bytes, the command stopped once it prints more
 * (`stop`), or its last `limit` bytes, the command left running (`tail`).
 */
export interface OutputBound {
  readonly limit: number
  readonly past: 'stop' | 'tail'
}

export interface CommandBounds {
  readonly timeoutMs: number
  readonly stdout: OutputBound
  readonly stderr: OutputBound
}

class OutputExceeded extends Data.TaggedError('OutputExceeded') {}

const TIMED_OUT: BoundedCommandEnd = { _tag: 'TimedOut' }

/** The bytes of one output pipe; decoded once, at the end. */
class OutputBytes {
  private chunks: Uint8Array[] = []
  private size = 0
  private readonly bound: OutputBound

  constructor(bound: OutputBound) {
    this.bound = bound
  }

  /** Keeps `chunk`; false when a `stop` bound was passed. */
  add(chunk: Uint8Array) {
    this.chunks.push(chunk)
    this.size += chunk.byteLength
    if (this.size <= this.bound.limit) return true
    if (this.bound.past === 'stop') return false
    // A tail keeps whole chunks while they fit; the text is cut to the limit when read.
    while (
      this.chunks.length > 1 &&
      this.size - (this.chunks[0]?.byteLength ?? 0) >= this.bound.limit
    ) {
      this.size -= this.chunks.shift()?.byteLength ?? 0
    }
    return true
  }

  text() {
    const bytes = new Uint8Array(this.size)
    let offset = 0
    for (const chunk of this.chunks) {
      bytes.set(chunk, offset)
      offset += chunk.byteLength
    }
    const kept =
      this.bound.past === 'tail'
        ? bytes.subarray(Math.max(0, this.size - this.bound.limit))
        : bytes.subarray(0, this.bound.limit)
    return new TextDecoder('utf-8', { ignoreBOM: true }).decode(kept)
  }
}

function collect(stream: Stream.Stream<Uint8Array, PlatformError>, output: OutputBytes) {
  return Stream.runForEachArray(stream, (chunks) => {
    for (const chunk of chunks) {
      if (!output.add(chunk)) return Effect.fail(new OutputExceeded())
    }
    return Effect.void
  })
}

/** Runs `command` to its end or its bound; never fails. */
export function runBoundedCommand(command: ChildProcess.Command, bounds: CommandBounds) {
  const stdout = new OutputBytes(bounds.stdout)
  const stderr = new OutputBytes(bounds.stderr)
  const run = Effect.scoped(
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner
      const handle = yield* spawner.spawn(command)
      yield* Effect.all([collect(handle.stdout, stdout), collect(handle.stderr, stderr)], {
        concurrency: 'unbounded',
        discard: true,
      })
      return yield* handle.exitStatus
    }),
  )
  return Effect.timeoutOption(run, bounds.timeoutMs).pipe(
    Effect.map((status) => {
      const end: BoundedCommandEnd = Option.getOrElse(status, () => TIMED_OUT)
      return end
    }),
    Effect.catchTag('OutputExceeded', () =>
      Effect.succeed<BoundedCommandEnd>({ _tag: 'OutputExceeded' }),
    ),
    Effect.catchTag('PlatformError', (error) =>
      Effect.succeed<BoundedCommandEnd>({ _tag: 'Failed', error }),
    ),
    Effect.map((end) => {
      const result: BoundedCommandResult = { stdout: stdout.text(), stderr: stderr.text(), end }
      return result
    }),
  )
}
