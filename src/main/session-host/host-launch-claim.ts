import * as Effect from 'effect/Effect'
import type * as FileSystem from 'effect/FileSystem'
import { sessionHostLaunchClaimPath } from '../boot/session-host-layout'
import { fileModifiedMs, isNotFound, withFileSystem } from '../platform/platform-file-errors'

/**
 * How long a launch claim holds, from when it was written: as long as a launched Host may take to
 * listen before a client gives up on it (`PRELAUNCHED_HOST_ANSWER_TIMEOUT_MS`). A claim older than
 * this, or whose process is gone, no longer stops another client from launching.
 */
export const HOST_LAUNCH_CLAIM_MS = 30_000

const PID_RADIX = 10

/** `process.kill(pid, 0)` answers whether the process exists; EPERM means it does, as another user's. */
export function isProcessAlive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'EPERM'
  }
}

/** What a claim holds: its process's id and its own token; the boot shim writes the same. */
function hostLaunchClaimText(pid: number, token: string) {
  return `${String(pid)} ${token}\n`
}

export interface HostLaunchClaims {
  /** Whether another live process claimed a launch of this profile's Host, recently enough to wait. */
  readonly launchingElsewhere: (stateRoot: string) => Promise<boolean>
  /**
   * Claims the launch for this process, just before it launches. Answers the claim's token, for
   * `release`; null when the claim could not be written.
   */
  readonly claim: (stateRoot: string) => Promise<string | null>
  /** Removes the claim `token` names once its launch has settled; any other claim is left. */
  readonly release: (stateRoot: string, token: string) => Promise<void>
}

/**
 * A profile's launch claim (`host-launch.pid` in the Host state root): between a client launching a
 * Host and that Host taking the profile's ownership, the profile looks free, with no socket and no
 * owner, for as long as the Host takes to load (a second and more on an AppImage). A client that
 * started then launched a second Host, which found the profile owned and exited. The launching
 * process writes its id here first, the desktop app's boot shim included, and a client that finds
 * another live process's claim younger than `HOST_LAUNCH_CLAIM_MS` waits for that Host.
 *
 * Each claim holds its process's id and a token of its own (`<pid> <token>`), and only the launch
 * that wrote a claim removes it: not another process's that replaced it, nor another launch of the
 * same process (the boot shim's and `ensureLocalSessionHost`'s). A release reads the claim, then
 * removes it; a claim another process writes between the two is removed with it, and that launch
 * is then judged by ownership alone.
 *
 * Two clients that judge the profile free at the same instant can still both launch; the second
 * Host then finds the profile owned and exits, as every Host that loses the ownership race does.
 */
export function makeHostLaunchClaims(
  input: {
    readonly pid?: number
    readonly isProcessAlive?: (pid: number) => boolean
    readonly now?: () => number
  } = {},
) {
  const pid = input.pid ?? process.pid
  const alive = input.isProcessAlive ?? isProcessAlive
  const now = input.now ?? Date.now

  /** The process and token a claim names and when it was written; null when there is none. */
  const readClaim = (fs: FileSystem.FileSystem, file: string) =>
    Effect.gen(function* () {
      const [owner = '', token = ''] = (yield* fs.readFileString(file)).trim().split(' ')
      const claimant = Number.parseInt(owner, PID_RADIX)
      const written = fileModifiedMs(yield* fs.stat(file))
      return Number.isInteger(claimant) && claimant > 0 ? { pid: claimant, token, written } : null
    }).pipe(Effect.catchIf(isNotFound, () => Effect.succeed(null)))

  const claims: HostLaunchClaims = {
    // A claim that cannot be read stops no launch: the ownership race still settles it.
    launchingElsewhere: (stateRoot) =>
      withFileSystem((fs) =>
        readClaim(fs, sessionHostLaunchClaimPath(stateRoot)).pipe(
          Effect.map((claim) => {
            if (claim === null || claim.pid === pid) return false
            return now() - claim.written < HOST_LAUNCH_CLAIM_MS && alive(claim.pid)
          }),
          Effect.orElseSucceed(() => false),
        ),
      ),
    claim: (stateRoot) =>
      withFileSystem((fs) =>
        Effect.gen(function* () {
          const file = sessionHostLaunchClaimPath(stateRoot)
          const token = globalThis.crypto.randomUUID()
          const temporary = `${file}.${token}.tmp`
          yield* fs.makeDirectory(stateRoot, { recursive: true })
          // It holds no secret: the file's mode is the umask's.
          yield* fs.writeFileString(temporary, hostLaunchClaimText(pid, token))
          // Renamed into place, so a reader never sees the file without its process id.
          yield* fs
            .rename(temporary, file)
            .pipe(Effect.onError(() => fs.remove(temporary).pipe(Effect.ignore)))
          return token
        }).pipe(Effect.orElseSucceed(() => null)),
      ),
    release: (stateRoot, token) =>
      withFileSystem((fs) =>
        Effect.gen(function* () {
          const file = sessionHostLaunchClaimPath(stateRoot)
          const claim = yield* readClaim(fs, file)
          if (claim?.pid !== pid || claim.token !== token) return
          yield* fs.remove(file)
        }).pipe(Effect.ignore),
      ),
  }
  return claims
}

/** This process's launch claims. */
export const hostLaunchClaims = makeHostLaunchClaims()
