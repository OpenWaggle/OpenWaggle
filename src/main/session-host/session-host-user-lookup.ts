/**
 * The user lookup that tells a stale Session Host (ADR 0110): a new process runs `/usr/bin/id -un`,
 * which prints the user's name, or the numeric user ID when the lookup fails. It must be a new
 * process: one that had looked up its user once went on succeeding after its login had ended,
 * while a child it started failed. Only macOS is checked; elsewhere the answer is `unknown`.
 */
import { type UserLookupResult, userLookupFromOutput } from '@shared/domain/stale-session-host'
import * as Effect from 'effect/Effect'
import * as ChildProcess from 'effect/process/ChildProcess'
import { runBoundedCommand } from '../adapters/bounded-command'
import { runPlatformEffect } from '../platform/platform-services'

/** `id` answers in about 3 ms; a lookup that hangs is as unreadable as one that fails to start. */
export const USER_LOOKUP_TIMEOUT_MS = 2_000
/** How long the Host waits before it looks a second time, so one failed lookup is not stale. */
export const HOST_USER_LOOKUP_RETRY_PAUSE_MS = 250
const USER_LOOKUP_OUTPUT_BYTES = 1024
const ID_COMMAND = '/usr/bin/id'

/** One `id -un` in a new process; never fails. */
function lookUpUserOnce(userId: number) {
  return runBoundedCommand(
    ChildProcess.make(ID_COMMAND, ['-un'], {
      env: { LC_ALL: 'C' },
      extendEnv: true,
      stdin: 'ignore',
    }),
    {
      timeoutMs: USER_LOOKUP_TIMEOUT_MS,
      stdout: { limit: USER_LOOKUP_OUTPUT_BYTES, past: 'stop' },
      stderr: { limit: USER_LOOKUP_OUTPUT_BYTES, past: 'tail' },
    },
  ).pipe(
    Effect.map(({ stdout, end }) => {
      const result: UserLookupResult =
        end._tag === 'Exited' && end.code === 0 ? userLookupFromOutput(stdout, userId) : 'unknown'
      return result
    }),
  )
}

export interface UserLookupDependencies {
  readonly platform: NodeJS.Platform
  /** The process's user ID, as `id` prints it when the lookup fails; undefined on Windows. */
  readonly userId: number | undefined
  readonly lookUp: (userId: number) => Promise<UserLookupResult>
  readonly wait: (milliseconds: number) => Promise<void>
}

export const defaultUserLookupDependencies: UserLookupDependencies = {
  platform: process.platform,
  userId: process.geteuid?.(),
  lookUp: (userId) => runPlatformEffect(lookUpUserOnce(userId)),
  wait: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
}

/** The asking client's own lookup: one look, in a process it starts now. */
export async function lookUpOwnUser(
  dependencies: UserLookupDependencies = defaultUserLookupDependencies,
) {
  if (dependencies.platform !== 'darwin' || dependencies.userId === undefined) {
    return 'unknown' satisfies UserLookupResult
  }
  const unreadable: UserLookupResult = 'unknown'
  return dependencies.lookUp(dependencies.userId).catch(() => unreadable)
}

/**
 * The Host's lookup: a failed one is tried again after a short pause, and only two failures in a
 * row answer `failed`.
 */
export async function lookUpHostUser(
  dependencies: UserLookupDependencies = defaultUserLookupDependencies,
) {
  const first = await lookUpOwnUser(dependencies)
  if (first !== 'failed') return first
  await dependencies.wait(HOST_USER_LOOKUP_RETRY_PAUSE_MS)
  return lookUpOwnUser(dependencies)
}
