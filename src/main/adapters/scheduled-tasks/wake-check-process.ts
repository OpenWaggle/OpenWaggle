import {
  HEARTBEAT_WAKE_CHECK_OUTPUT_LIMIT_BYTES,
  HEARTBEAT_WAKE_CHECK_TIMEOUT_MS,
} from '@shared/types/scheduled-task-heartbeat'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import type { PlatformError } from 'effect/PlatformError'
import * as ChildProcess from 'effect/process/ChildProcess'
import type { ExitStatus } from 'effect/process/ChildProcessSpawner'
import * as Stream from 'effect/Stream'
import { appLifecycle } from '../../desktop-shell/app-lifecycle'
import type {
  WakeCheckExecution,
  WakeCheckRequest,
} from '../../domain/scheduled-tasks/wake-check-decision'
import { getInteractiveTerminalEnv } from '../../env'
import { runPlatformEffect } from '../../platform/platform-services'
import { processCommand } from '../project-actions/action-process'

/** How long output may keep arriving after the command exits, from something it left running. */
const EXIT_DRAIN_MS = 500

export interface WakeCheckProcessOptions {
  readonly appVersion: string
  readonly timeoutMs?: number
  readonly outputLimitBytes?: number
}

/** Collects one stream up to the cap and drains the rest, so a chatty command never blocks. */
function boundedStream(limit: number) {
  const chunks: Uint8Array[] = []
  let bytes = 0
  let truncated = false
  return {
    push(chunk: Uint8Array) {
      const room = limit - bytes
      if (room <= 0) {
        truncated = true
        return
      }
      const kept = chunk.byteLength > room ? chunk.subarray(0, room) : chunk
      if (kept.byteLength < chunk.byteLength) truncated = true
      chunks.push(kept)
      bytes += kept.byteLength
    },
    // The cut at the cap may land inside a character: a streaming decode holds back its partial
    // bytes. Uncut output decodes whole, so a lone invalid byte still counts as printing something.
    text: () => {
      const joined = new Uint8Array(bytes)
      let offset = 0
      for (const chunk of chunks) {
        joined.set(chunk, offset)
        offset += chunk.byteLength
      }
      return new TextDecoder().decode(joined, { stream: truncated })
    },
    get truncated() {
      return truncated
    },
  }
}

function startFailure(message: string) {
  return {
    exitCode: null,
    signal: null,
    timedOut: false,
    stdout: '',
    stderr: '',
    truncated: false,
    startError: message,
  } satisfies WakeCheckExecution
}

function workingDirectoryProblem(workingPath: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    return yield* fs.stat(workingPath).pipe(
      Effect.map((info) =>
        info.type === 'Directory' ? null : 'The Session workspace is not a directory.',
      ),
      Effect.orElseSucceed(() => 'The Session workspace no longer exists.'),
    )
  })
}

function drain(
  stream: Stream.Stream<Uint8Array, PlatformError>,
  into: ReturnType<typeof boundedStream>,
) {
  return Stream.runForEach(stream, (chunk) => Effect.sync(() => into.push(chunk)))
}

/**
 * Runs the command in its own process group on POSIX (Effect's default) and kills the group, or
 * the Windows tree, when the run's scope closes: after the timeout, or once the command exited and
 * its output closed or `EXIT_DRAIN_MS` passed, so nothing it left running survives the check.
 */
function runCommand(
  execution: { readonly command: string; readonly args: readonly string[] },
  workingPath: string,
  environment: Record<string, string>,
  timeoutMs: number,
  limit: number,
) {
  return Effect.scoped(
    Effect.gen(function* () {
      const stdout = boundedStream(limit)
      const stderr = boundedStream(limit)
      const observed: { exit: ExitStatus | null } = { exit: null }
      const handle = yield* ChildProcess.make(execution.command, [...execution.args], {
        cwd: workingPath,
        env: environment,
        killSignal: 'SIGKILL',
        stdin: 'ignore',
        windowsHide: true,
      })
      const exit = yield* handle.exitStatus.pipe(
        Effect.tap((status) => Effect.sync(() => (observed.exit = status))),
        Effect.forkScoped,
      )
      const output = yield* Effect.all(
        [drain(handle.stdout, stdout), drain(handle.stderr, stderr)],
        {
          concurrency: 'unbounded',
          discard: true,
        },
      ).pipe(Effect.forkScoped)
      const exited = yield* Fiber.join(exit).pipe(Effect.timeoutOption(timeoutMs))
      const timedOut = Option.isNone(exited)
      if (timedOut) {
        yield* Effect.forkScoped(Effect.ignore(handle.kill({ killSignal: 'SIGKILL' })))
      }
      // A process the kill could not reach, or one the command left running, may hold the output
      // open: it gets no more time than this.
      yield* Effect.ignore(
        Effect.all([Fiber.join(output), Fiber.join(exit)]).pipe(
          Effect.timeoutOption(EXIT_DRAIN_MS),
        ),
      )
      const status = observed.exit
      const result: WakeCheckExecution = {
        exitCode: status?._tag === 'Exited' ? status.code : null,
        signal: status?._tag === 'Signaled' ? status.signal : null,
        timedOut,
        stdout: stdout.text(),
        stderr: stderr.text(),
        truncated: stdout.truncated || stderr.truncated,
      }
      return result
    }),
  )
}

/**
 * Runs a Heartbeat's Wake check (#388) the way a Project action runs a command: the user's shell
 * in the Session's workspace, with the interactive terminal environment (app-control and code
 * injection variables removed) plus the workspace paths. It gets no input, a 30 s limit after
 * which its whole process tree is killed, and 16 KiB of output per stream.
 */
export async function runWakeCheckProcess(
  request: WakeCheckRequest,
  options: WakeCheckProcessOptions,
) {
  const problem = await runPlatformEffect(workingDirectoryProblem(request.workingPath))
  if (problem) return startFailure(problem)
  const environment = getInteractiveTerminalEnv(options.appVersion, {
    OPENWAGGLE_PROJECT_ROOT: request.projectPath ?? request.workingPath,
    OPENWAGGLE_WORKTREE_PATH: request.workingPath,
  })
  let execution: { readonly command: string; readonly args: readonly string[] }
  try {
    execution = await processCommand(
      { type: 'command', command: request.command, cwd: request.workingPath },
      environment,
    )
  } catch (error) {
    return startFailure(error instanceof Error ? error.message : String(error))
  }
  const run = runCommand(
    execution,
    request.workingPath,
    environment,
    options.timeoutMs ?? HEARTBEAT_WAKE_CHECK_TIMEOUT_MS,
    options.outputLimitBytes ?? HEARTBEAT_WAKE_CHECK_OUTPUT_LIMIT_BYTES,
  )
  return runPlatformEffect(
    run.pipe(Effect.catch((error) => Effect.succeed(startFailure(error.message)))),
  )
}

/** The Session Host's Wake check runner, with this app's version in the terminal environment. */
export function runHostWakeCheck(request: WakeCheckRequest) {
  return Effect.promise(() => runWakeCheckProcess(request, { appVersion: appLifecycle.version() }))
}
