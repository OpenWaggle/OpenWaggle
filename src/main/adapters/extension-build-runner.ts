import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import { BASE_TEN } from '@shared/constants/math'
import { BYTES_PER_KIBIBYTE } from '@shared/constants/resource-limits'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ChildProcess from 'effect/process/ChildProcess'
import { match } from '@diegogbrisa/ts-match'
import { getSafeChildEnv } from '../env'
import { ExtensionBuildRunnerError } from '../errors'
import { PlatformServicesLive } from '../platform/platform-services'
import { ExtensionBuildRunner } from '../ports/extension-build-runner'
import { type BoundedCommandEnd, runBoundedCommand } from './bounded-command'
import { failureMessage } from '../platform/platform-file-errors'

const BUILD_MAX_BUFFER = BASE_TEN * BYTES_PER_KIBIBYTE * BYTES_PER_KIBIBYTE
const SUCCESS_EXIT_CODE = 0

function childEnv() {
  const result: Record<string, string> = {}
  for (const [key, value] of Object.entries(getSafeChildEnv())) {
    if (value !== undefined) {
      result[key] = value
    }
  }
  return result
}

/** Why a build that did not exit with a code ended, when it printed nothing to say so. */
function endDescription(end: BoundedCommandEnd, command: string) {
  return match(end)
    .with({ _tag: 'Exited' }, () => `Command failed: ${command}`)
    .with({ _tag: 'Signaled' }, ({ signal }) => `The build command was stopped by ${signal}.`)
    .with(
      { _tag: 'TimedOut' },
      () =>
        `The build command did not finish within ${String(OPENWAGGLE_EXTENSION.LIMITS.BUILD_COMMAND_TIMEOUT_MS)} ms.`,
    )
    .with(
      { _tag: 'OutputExceeded' },
      () => `The build command printed more than ${String(BUILD_MAX_BUFFER)} bytes.`,
    )
    .with({ _tag: 'Failed' }, ({ error }) => failureMessage(error))
    .exhaustive()
}

/**
 * Runs the approved command in the package's folder through the system shell (`/bin/sh -c`, or
 * `cmd.exe /d /s /c` on Windows), bounded in time and output. A command that did not exit with
 * code 0 is a result, not a failure: its code, or null when it was stopped or never ran.
 */
function runBuildCommand(input: { readonly packagePath: string; readonly command: string }) {
  const command = ChildProcess.make(input.command, [], {
    cwd: input.packagePath,
    env: childEnv(),
    shell: true,
    stdin: 'ignore',
    windowsHide: true,
  })
  return Effect.map(
    runBoundedCommand(command, {
      timeoutMs: OPENWAGGLE_EXTENSION.LIMITS.BUILD_COMMAND_TIMEOUT_MS,
      stdout: { limit: BUILD_MAX_BUFFER, past: 'stop' },
      stderr: { limit: BUILD_MAX_BUFFER, past: 'stop' },
    }),
    ({ stdout, stderr, end }) => {
      const exitCode = end._tag === 'Exited' ? Number(end.code) : null
      return {
        exitCode,
        stdout,
        stderr:
          exitCode === SUCCESS_EXIT_CODE || stderr.trim().length > 0
            ? stderr
            : endDescription(end, input.command),
      }
    },
  )
}

export const ExtensionBuildRunnerLive = Layer.succeed(
  ExtensionBuildRunner,
  ExtensionBuildRunner.of({
    run: (input) =>
      runBuildCommand(input).pipe(
        Effect.provide(PlatformServicesLive),
        Effect.catchDefect((cause) =>
          Effect.fail(new ExtensionBuildRunnerError({ operation: 'run', cause })),
        ),
      ),
  }),
)
