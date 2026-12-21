/** The `gh` and `which` commands the feedback handlers run, on the platform's child processes. */
import { BASE_TEN } from '@shared/constants/math'
import { BYTES_PER_KIBIBYTE } from '@shared/constants/resource-limits'
import * as ChildProcess from 'effect/process/ChildProcess'
import { type BoundedCommandEnd, runBoundedCommand } from '../adapters/bounded-command'
import { runPlatformEffect } from '../platform/platform-services'
import { failureMessage } from '../platform/platform-file-errors'

const GH_OUTPUT_LIMIT = BASE_TEN * BYTES_PER_KIBIBYTE * BYTES_PER_KIBIBYTE

/** Why a command that did not succeed failed, in the words `execFile` used. */
function commandFailure(command: string, args: readonly string[], end: BoundedCommandEnd) {
  if (end._tag === 'Failed') return failureMessage(end.error)
  if (end._tag === 'OutputExceeded') return 'stdout maxBuffer length exceeded'
  return `Command failed: ${[command, ...args].join(' ')}`
}

/**
 * Runs `command` to its end, as `execFile` did: what it printed, or a rejection with its standard
 * error (or why it failed when it printed none) when it does not exit with 0.
 */
export async function execFilePromise(
  command: string,
  args: readonly string[],
  options?: { env?: NodeJS.ProcessEnv; timeoutMs?: number },
) {
  const result = await runPlatformEffect(
    runBoundedCommand(
      ChildProcess.make(command, args, {
        ...(options?.env ? { env: options.env } : {}),
        stdin: 'ignore',
        detached: false,
      }),
      {
        timeoutMs: options?.timeoutMs ?? Number.POSITIVE_INFINITY,
        stdout: { limit: GH_OUTPUT_LIMIT, past: 'stop' },
        stderr: { limit: GH_OUTPUT_LIMIT, past: 'stop' },
      },
    ),
  )
  if (result.end._tag === 'Exited' && Number(result.end.code) === 0) {
    return { stdout: result.stdout, stderr: result.stderr }
  }
  // Standard error says best why the command failed.
  throw new Error(result.stderr || commandFailure(command, args, result.end))
}
