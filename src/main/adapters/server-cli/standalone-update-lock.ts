import * as Effect from 'effect/Effect'
import * as ChildProcess from 'effect/process/ChildProcess'
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner'
import { CliError } from '../../cli-error'
import { PlatformServicesLive } from '../../platform/platform-services'
import { openExistingLockFile, openLockFile } from '../protected-files/lock-files'

/*
 * One install or update changes the standalone Host root at a time (ADR 0095). `openwaggle update`
 * (except `--check`) and `install.sh --server` hold a kernel `flock` on `<hostRoot>/.update.lock`.
 * The kernel drops it when the last descriptor of that open file closes, at exit, crash or
 * SIGKILL alike, so a lock is never stale. The file stays; its presence means nothing.
 *
 * Node has no flock call, so `flock -n -E 75 9` (util-linux) takes the lock on this process's
 * open file, passed to it as descriptor 9. The lock belongs to the open file, not to that child:
 * it lasts until this process closes the file. Node opens every file close-on-exec and passes a child only
 * what its stdio names, so no other child (the Host that `host start` or systemd starts) holds it.
 */

export const UPDATE_LOCK_FILE_NAME = '.update.lock'
const LOCK_FILE_MODE = 0o600
/**
 * What `flock -n -E` exits with when another open file holds the lock, as in install.sh:
 * EX_TEMPFAIL, apart from flock's own failure (1).
 */
export const FLOCK_BUSY_EXIT = 75

/** `held`: this open file holds the lock. `busy`: another one does. Otherwise why it failed. */
export type FlockOutcome = 'held' | 'busy' | { readonly failure: string }

/** Tries `flock -n` on the open file `fd`, without waiting. */
export type TryFlock = (fd: number) => Promise<FlockOutcome>

/** What a `flock -n -E 75` exit status says. */
export function flockOutcome(code: number) {
  if (code === 0) return 'held' satisfies FlockOutcome
  if (code === FLOCK_BUSY_EXIT) return 'busy' satisfies FlockOutcome
  return { failure: `flock -n exited with status ${String(code)}` } satisfies FlockOutcome
}

function spawnFailure(error: unknown) {
  const reason: unknown =
    typeof error === 'object' && error !== null && 'reason' in error ? error.reason : undefined
  const missing =
    typeof reason === 'object' && reason !== null && '_tag' in reason && reason._tag === 'NotFound'
  const failure = missing
    ? 'the flock command (util-linux) is not installed'
    : `flock could not run: ${error instanceof Error ? error.message : String(error)}`
  return { failure } satisfies FlockOutcome
}

/** Runs `flock -n -E 75 9` with the open file `fd` as the child's descriptor 9, and nothing else. */
export const tryFlock: TryFlock = (fd) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const spawner = yield* ChildProcessSpawner
        const handle = yield* spawner.spawn(
          ChildProcess.make('flock', ['-n', '-E', String(FLOCK_BUSY_EXIT), '9'], {
            stdin: 'ignore',
            stdout: 'ignore',
            stderr: 'ignore',
            additionalFds: { fd9: fd },
          }),
        )
        return flockOutcome(Number(yield* handle.exitCode))
      }),
    ).pipe(
      Effect.catch((error) => Effect.succeed(spawnFailure(error))),
      Effect.provide(PlatformServicesLive),
    ),
  )

function busy(hostRoot: string) {
  return new CliError(
    'conflict',
    `Another OpenWaggle install or update is changing ${hostRoot}, so openwaggle update changed nothing. Run it again once that finishes.`,
  )
}

function cannotLock(lockFile: string, reason: unknown) {
  const detail = reason instanceof Error ? reason.message : String(reason)
  return new CliError(
    'internal',
    `Could not lock ${lockFile}, which lets one install or update change the Session Host at a time: ${detail}`,
  )
}

/**
 * Runs `body` while this process holds the update lock of `hostRoot` (`lockFile` in it), and
 * closes the lock file however `body` ends. Fails with a conflict (status 6) while another run
 * holds it, and with status 1 when the lock cannot be tried.
 */
export async function withUpdateLock<A>(input: {
  readonly hostRoot: string
  readonly lockFile: string
  readonly flock: TryFlock
  readonly body: () => Promise<A>
}) {
  const file = await openLockFile(input.lockFile, LOCK_FILE_MODE).catch((error: unknown) => {
    throw cannotLock(input.lockFile, error)
  })
  try {
    const outcome = await input.flock(file.descriptor)
    if (outcome === 'busy') throw busy(input.hostRoot)
    if (outcome !== 'held') throw cannotLock(input.lockFile, outcome.failure)
    return await input.body()
  } finally {
    await file.close().catch(() => undefined)
  }
}

/**
 * What `--check` says while another run holds the lock. `install.sh` looks for it in the output of
 * the `--check --json` it runs to read the saved channel, and stops.
 */
export const UPDATE_IN_PROGRESS_MESSAGE =
  'Another OpenWaggle install or update is changing the Session Host right now. Run openwaggle update --check again once it finishes.'

function cannotCheck(lockFile: string, reason: unknown) {
  const detail = reason instanceof Error ? reason.message : String(reason)
  return new CliError('internal', `Could not check the update lock ${lockFile}: ${detail}`)
}

function missing(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
}

/**
 * Whether another run holds the update lock in `lockFile`, for `--check`, which holds the lock
 * only for the instant it tries it, on a read-only descriptor it closes at once. A missing lock
 * file says no; a lock that cannot be tried fails (status 1) rather than read as free.
 */
export async function updateLockBusy(lockFile: string, flock: TryFlock) {
  const file = await openExistingLockFile(lockFile).catch((error: unknown) => {
    if (missing(error)) return undefined
    throw cannotCheck(lockFile, error)
  })
  if (file === undefined) return false
  try {
    const outcome = await flock(file.descriptor)
    if (outcome === 'held') return false
    if (outcome === 'busy') return true
    throw cannotCheck(lockFile, outcome.failure)
  } finally {
    await file.close().catch(() => undefined)
  }
}
