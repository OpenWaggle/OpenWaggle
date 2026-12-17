import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import type { PlatformError } from 'effect/PlatformError'
import * as ChildProcess from 'effect/process/ChildProcess'
import type { ExitStatus } from 'effect/process/ChildProcessSpawner'
import * as Stream from 'effect/Stream'
import { getSafeChildEnv } from '../../env'
import { runPlatformEffect } from '../../platform/platform-services'

const EXEC_TIMEOUT_MS = 4_000
/** What `execFile` kept of each stream before failing the command, which these probes inherit. */
const MAX_OUTPUT_BYTES = 1024 * 1024

export interface TerminalProcessCommandResult {
  readonly ok: boolean
  readonly output: string
  readonly errorOutput: string
  readonly exitCode: string | number | null
}

class OutputTooLarge {
  readonly _tag = 'OutputTooLarge'
}

function childEnvironment() {
  return Object.fromEntries(
    Object.entries(getSafeChildEnv()).filter((entry) => entry[1] !== undefined),
  )
}

const failed = (output = '', errorOutput = '') =>
  ({ ok: false, output, errorOutput, exitCode: null }) satisfies TerminalProcessCommandResult

/** The stream's text, decoded once at the end; more than the bound fails the command. */
function collectText(stream: Stream.Stream<Uint8Array, PlatformError>) {
  const chunks: Uint8Array[] = []
  let bytes = 0
  return Stream.runForEach(stream, (chunk) => {
    bytes += chunk.byteLength
    if (bytes > MAX_OUTPUT_BYTES) return Effect.fail(new OutputTooLarge())
    chunks.push(chunk)
    return Effect.void
  }).pipe(
    Effect.map(() => {
      const joined = new Uint8Array(bytes)
      let offset = 0
      for (const chunk of chunks) {
        joined.set(chunk, offset)
        offset += chunk.byteLength
      }
      return new TextDecoder().decode(joined)
    }),
  )
}

function commandResult(status: ExitStatus, output: string, errorOutput: string) {
  // A signal is not an exit code: `execFile` reported a killed command with a null code too.
  const exitCode = status._tag === 'Exited' ? status.code : null
  return {
    ok: exitCode === 0,
    output,
    errorOutput,
    exitCode,
  } satisfies TerminalProcessCommandResult
}

/** A failed result once `signal` aborts; without a signal it never answers. */
function abortedBy(signal: AbortSignal | undefined) {
  if (signal === undefined) return Effect.never
  return Effect.callback<TerminalProcessCommandResult>((resume) => {
    if (signal.aborted) {
      resume(Effect.succeed(failed()))
      return
    }
    const onAbort = () => resume(Effect.succeed(failed()))
    signal.addEventListener('abort', onAbort, { once: true })
    return Effect.sync(() => signal.removeEventListener('abort', onAbort))
  })
}

/**
 * Runs a short process probe (`ps`, `pgrep`, `lsof`) and answers with its output whatever happens:
 * a failed start, a timeout or an abort is a result with `ok: false`, never a rejection. Stopping
 * the probe early closes its scope, which kills it.
 */
export function runTerminalProcessCommand(
  command: string,
  args: readonly string[],
  timeoutMs = EXEC_TIMEOUT_MS,
  signal?: AbortSignal,
) {
  const run = Effect.scoped(
    Effect.gen(function* () {
      const handle = yield* ChildProcess.make(command, [...args], {
        env: childEnvironment(),
        // Like `execFile`: the probe stays in our process group and gets no input.
        detached: false,
        stdin: 'ignore',
      })
      const [output, errorOutput, status] = yield* Effect.all(
        [collectText(handle.stdout), collectText(handle.stderr), handle.exitStatus],
        { concurrency: 'unbounded' },
      )
      return commandResult(status, output, errorOutput)
    }),
  )
  return runPlatformEffect(
    run.pipe(
      Effect.timeoutOption(timeoutMs),
      Effect.map(Option.getOrElse(() => failed())),
      Effect.catch(() => Effect.succeed(failed())),
      Effect.raceFirst(abortedBy(signal)),
    ),
  )
}
