import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { CliError } from '../../cli-error'

/*
 * One install or update changes the standalone Host root at a time (ADR 0095). `openwaggle update`
 * (except `--check`) and `install.sh --server` take the same lock, with the same rules:
 *
 * - The lock is the folder `<hostRoot>/.update.lock.d`, made with `mkdir`, which only one process
 *   can create. Its `owner` file, created with `O_EXCL`, says who holds it: `pid=`, `start=` (field
 *   22 of `/proc/<pid>/stat`) and `boot=` (`/proc/sys/kernel/random/boot_id`).
 * - A lock is stale when its boot ID is not this boot's, when its process is gone (ESRCH; EPERM
 *   is a live process of another account), or when its PID now names a process that started at
 *   another time. A lock without a readable owner is one being written for 10 seconds, then stale.
 * - Taking over a stale lock renames its `owner` file to a name of this run's own, which only one
 *   run can do, and judges the renamed file again. Still stale, it is removed and this run creates
 *   `owner` with `O_EXCL`; another run that got there first makes that fail. Live (another run took
 *   the lock over after this one read it), it is written back with `O_EXCL`, which never replaces a
 *   file. Meanwhile the lock has no owner and has just changed, so it reads as being written.
 * - The holder removes the folder when it finishes, if its `owner` file is still the one it wrote.
 */

export const UPDATE_LOCK_DIRECTORY_NAME = '.update.lock.d'
export const UPDATE_LOCK_OWNER_FILE_NAME = 'owner'
const PRIVATE_DIRECTORY_MODE = 0o700
const PRIVATE_FILE_MODE = 0o600
const LOCK_ATTEMPTS = 3
/** How long a lock without a readable owner may still be one another run is writing. */
export const UNREADABLE_LOCK_GRACE_MS = 10_000
/** Field 22 of `/proc/<pid>/stat` (the start time), counted from field 3, after the `)`. */
const START_TIME_INDEX = 19
/** What ends the command name in `/proc/<pid>/stat`. */
const NAME_END = ') '

/** This process, and how the lock tells whether another one is still running. */
export interface UpdateLockProcess {
  readonly pid: number
  readonly now: () => number
  /** False only when the system says there is no such process (ESRCH). */
  readonly isAlive: (pid: number) => boolean
  /** Where `/proc` is: the boot ID and each process's start time come from it. */
  readonly procRoot: string
}

export function processIsAlive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // Only ESRCH says the process is gone. EPERM is a process of another account.
    return !(error instanceof Error && 'code' in error && error.code === 'ESRCH')
  }
}

export function currentUpdateLockProcess() {
  const owner: UpdateLockProcess = {
    pid: process.pid,
    now: () => Date.now(),
    isAlive: processIsAlive,
    procRoot: '/proc',
  }
  return owner
}

export interface UpdateLock {
  readonly directory: string
  readonly content: string
}

interface LockOwner {
  readonly pid: number
  readonly start: string
  readonly boot: string
}

/** Whether a lock may be taken over, and the PID of a live holder when its owner says one. */
interface Verdict {
  readonly stale: boolean
  readonly pid?: number
}

export function parseLockOwner(text: string) {
  const fields = new Map(
    text
      .split('\n')
      .filter((line) => line.includes('='))
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
  )
  const pid = Number(fields.get('pid'))
  if (!Number.isInteger(pid) || pid <= 0) return undefined
  const owner: LockOwner = { pid, start: fields.get('start') ?? '', boot: fields.get('boot') ?? '' }
  return owner
}

function readText(file: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    return yield* fs.readFileString(file).pipe(Effect.orElseSucceed(() => undefined))
  })
}

function bootId(procRoot: string) {
  return readText(`${procRoot}/sys/kernel/random/boot_id`).pipe(
    Effect.map((text) => text?.trim() ?? ''),
  )
}

function processStartTime(procRoot: string, pid: number) {
  return readText(`${procRoot}/${String(pid)}/stat`).pipe(
    Effect.map((text) => {
      if (text === undefined) return ''
      const afterName = text.slice(text.lastIndexOf(')') + NAME_END.length)
      return afterName.split(' ')[START_TIME_INDEX] ?? ''
    }),
  )
}

/** What this run writes into `owner`. */
function ownerContent(owner: UpdateLockProcess) {
  return Effect.gen(function* () {
    const start = yield* processStartTime(owner.procRoot, owner.pid)
    const boot = yield* bootId(owner.procRoot)
    return `pid=${String(owner.pid)}\nstart=${start}\nboot=${boot}\n`
  })
}

/**
 * Judges the owner file at `ownerFile`. Without one that reads, the lock is being written until
 * `ownerFile` (or, when there is none, `lockDirectory`) is older than the grace.
 */
function judge(ownerFile: string, lockDirectory: string, self: UpdateLockProcess) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const text = yield* readText(ownerFile)
    const owner = text === undefined ? undefined : parseLockOwner(text)
    if (owner === undefined) {
      const info = yield* fs
        .stat(text === undefined ? lockDirectory : ownerFile)
        .pipe(Effect.orElseSucceed(() => undefined))
      const modified = info?.mtime._tag === 'Some' ? info.mtime.value.getTime() : 0
      return { stale: self.now() - modified > UNREADABLE_LOCK_GRACE_MS } satisfies Verdict
    }
    const live: Verdict = { stale: false, pid: owner.pid }
    const boot = yield* bootId(self.procRoot)
    if (owner.boot && boot && owner.boot !== boot) return { stale: true } satisfies Verdict
    if (!self.isAlive(owner.pid)) return { stale: true } satisfies Verdict
    const start = yield* processStartTime(self.procRoot, owner.pid)
    if (owner.start && start && owner.start !== start) return { stale: true } satisfies Verdict
    return live
  })
}

function busy(lockDirectory: string, pid: number | undefined) {
  const who =
    pid === undefined ? 'Another OpenWaggle install or update' : `OpenWaggle process ${String(pid)}`
  return new CliError(
    'conflict',
    `${who} is installing or updating the Session Host, so openwaggle update changed nothing. Run it again once that finishes. If nothing is running, remove ${lockDirectory}.`,
  )
}

/**
 * Claims the stale owner file of a lock by renaming it, and judges it again. Returns the verdict on
 * the claimed file: stale, it is gone; live, it was written back.
 */
function claimStaleOwner(ownerFile: string, lockDirectory: string, self: UpdateLockProcess) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const claim = `${ownerFile}.claim-${globalThis.crypto.randomUUID()}`
    const claimed = yield* fs.rename(ownerFile, claim).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    )
    // No owner file to claim: the lock never got one, or another run claimed it first.
    if (!claimed) return { stale: true } satisfies Verdict
    const verdict = yield* judge(claim, lockDirectory, self)
    if (!verdict.stale) {
      const text = yield* readText(claim)
      if (text !== undefined) {
        yield* fs
          .writeFileString(ownerFile, text, { flag: 'wx', mode: PRIVATE_FILE_MODE })
          .pipe(Effect.ignore)
      }
    }
    yield* fs.remove(claim, { force: true }).pipe(Effect.ignore)
    return verdict
  })
}

function cannotCreate(lockDirectory: string, error: unknown) {
  const reason = error instanceof Error ? error.message : String(error)
  return new CliError(
    'internal',
    `Could not create ${lockDirectory}, the lock that lets one install or update change the Session Host at a time: ${reason}`,
  )
}

/** Takes the update lock of `hostRoot`, or fails with a conflict while another run holds it. */
export function acquireUpdateLock(hostRoot: string, self: UpdateLockProcess) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = path.join(hostRoot, UPDATE_LOCK_DIRECTORY_NAME)
    const ownerFile = path.join(directory, UPDATE_LOCK_OWNER_FILE_NAME)
    const content = yield* ownerContent(self)
    for (let attempt = 0; attempt < LOCK_ATTEMPTS; attempt += 1) {
      const madeError = yield* fs.makeDirectory(directory, { mode: PRIVATE_DIRECTORY_MODE }).pipe(
        Effect.as(undefined),
        Effect.catch((error) => Effect.succeed(error)),
      )
      if (madeError !== undefined) {
        const info = yield* fs.stat(directory).pipe(Effect.orElseSucceed(() => undefined))
        if (info?.type !== 'Directory') {
          return yield* Effect.fail(cannotCreate(directory, madeError))
        }
        const holder = yield* judge(ownerFile, directory, self)
        if (!holder.stale) return yield* Effect.fail(busy(directory, holder.pid))
        const claimed = yield* claimStaleOwner(ownerFile, directory, self)
        if (!claimed.stale) return yield* Effect.fail(busy(directory, claimed.pid))
      }
      const written = yield* fs
        .writeFileString(ownerFile, content, { flag: 'wx', mode: PRIVATE_FILE_MODE })
        .pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        )
      if (written) return { directory, content } satisfies UpdateLock
      if (madeError === undefined) {
        yield* fs.remove(directory, { recursive: true, force: true }).pipe(Effect.ignore)
        return yield* Effect.fail(cannotCreate(directory, `could not write ${ownerFile}`))
      }
      // Another run wrote its owner first, or the lock went away: look again.
    }
    return yield* Effect.fail(busy(directory, undefined))
  })
}

/** Removes the lock if its owner file is still the one this run wrote. */
export function releaseUpdateLock(lock: UpdateLock) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const text = yield* readText(`${lock.directory}/${UPDATE_LOCK_OWNER_FILE_NAME}`)
    if (text !== lock.content) return
    yield* fs.remove(lock.directory, { recursive: true, force: true }).pipe(Effect.ignore)
  })
}

/** The live holder of `hostRoot`'s update lock, or undefined when there is none or it is stale. */
export function liveUpdateLockHolder(hostRoot: string, self: UpdateLockProcess) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = path.join(hostRoot, UPDATE_LOCK_DIRECTORY_NAME)
    const exists = yield* fs.exists(directory).pipe(Effect.orElseSucceed(() => false))
    if (!exists) return undefined
    const verdict = yield* judge(path.join(directory, UPDATE_LOCK_OWNER_FILE_NAME), directory, self)
    return verdict.stale ? undefined : verdict
  })
}
