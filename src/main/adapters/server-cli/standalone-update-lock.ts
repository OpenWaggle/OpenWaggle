import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { CliError } from '../../cli-error'

/*
 * One install or update changes the standalone Host root at a time (ADR 0095). `openwaggle update`
 * (except `--check`) and `install.sh --server` both create `<hostRoot>/.update.lock` with
 * `O_CREAT | O_EXCL`, holding their process ID and start time, and remove it when they finish. A
 * lock whose process has exited is stale and the next run takes it over. One that cannot be read
 * yet is being written, unless it is older than a few seconds.
 */

export const UPDATE_LOCK_FILE_NAME = '.update.lock'
const PRIVATE_FILE_MODE = 0o600
const LOCK_ATTEMPTS = 2
/** How long a lock that cannot be read yet may still be one another run is writing. */
const UNREADABLE_LOCK_GRACE_MS = 10_000

/** This process, and how the lock tells whether another one is still running. */
export interface UpdateLockProcess {
  readonly pid: number
  readonly isAlive: (pid: number) => boolean
  readonly now: () => number
}

export function processIsAlive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM: the process exists but belongs to someone else.
    return error instanceof Error && 'code' in error && error.code === 'EPERM'
  }
}

export function currentUpdateLockProcess() {
  const owner: UpdateLockProcess = {
    pid: process.pid,
    isAlive: processIsAlive,
    now: () => Date.now(),
  }
  return owner
}

function lockOwnerPid(text: string) {
  try {
    const value: unknown = JSON.parse(text)
    if (typeof value !== 'object' || value === null) return undefined
    const pid: unknown = Reflect.get(value, 'pid')
    return typeof pid === 'number' && Number.isInteger(pid) && pid > 0 ? pid : undefined
  } catch {
    return undefined
  }
}

function busy(lockPath: string, pid: number | undefined) {
  const who =
    pid === undefined ? 'Another OpenWaggle install or update' : `OpenWaggle process ${String(pid)}`
  return new CliError(
    'conflict',
    `${who} is installing or updating the Session Host, so openwaggle update changed nothing. Run it again once that finishes. If nothing is running, remove ${lockPath}.`,
  )
}

/** Whether the lock another run left may be taken over: its process exited, or it never got written. */
function isStale(input: {
  readonly text: string
  readonly ageMs: number
  readonly owner: UpdateLockProcess
}) {
  const pid = lockOwnerPid(input.text)
  if (pid === undefined) return input.ageMs > UNREADABLE_LOCK_GRACE_MS
  return pid === input.owner.pid || !input.owner.isAlive(pid)
}

/**
 * Moves a stale lock aside and checks it is still the one that was read, so a run that took it
 * over meanwhile keeps its lock.
 */
function takeOver(lockPath: string, staleText: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const aside = `${lockPath}.stale-${globalThis.crypto.randomUUID()}`
    const moved = yield* fs.rename(lockPath, aside).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    )
    if (!moved) return
    const movedText = yield* fs.readFileString(aside).pipe(Effect.orElseSucceed(() => ''))
    if (movedText !== staleText) {
      yield* fs.rename(aside, lockPath).pipe(Effect.ignore)
      return yield* Effect.fail(busy(lockPath, lockOwnerPid(movedText)))
    }
    yield* fs.remove(aside, { force: true }).pipe(Effect.ignore)
  })
}

/** Takes the update lock of `hostRoot`, or fails with a conflict while another run holds it. */
export function acquireUpdateLock(hostRoot: string, owner: UpdateLockProcess) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const lockPath = path.join(hostRoot, UPDATE_LOCK_FILE_NAME)
    const content = `${JSON.stringify({ pid: owner.pid, startedAt: new Date(owner.now()).toISOString() })}\n`
    for (let attempt = 0; attempt < LOCK_ATTEMPTS; attempt += 1) {
      const created = yield* fs
        .writeFileString(lockPath, content, { flag: 'wx', mode: PRIVATE_FILE_MODE })
        .pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        )
      if (created) return { lockPath, content }
      const text = yield* fs.readFileString(lockPath).pipe(Effect.orElseSucceed(() => undefined))
      // Gone between the two calls: the run that held it finished, so try again.
      if (text === undefined) continue
      const info = yield* fs.stat(lockPath).pipe(Effect.orElseSucceed(() => undefined))
      const modified = info?.mtime._tag === 'Some' ? info.mtime.value.getTime() : 0
      if (!isStale({ text, ageMs: owner.now() - modified, owner })) {
        return yield* Effect.fail(busy(lockPath, lockOwnerPid(text)))
      }
      yield* takeOver(lockPath, text)
    }
    return yield* Effect.fail(busy(lockPath, undefined))
  })
}

/** Removes the lock if it is still the one this run wrote. */
export function releaseUpdateLock(lock: { readonly lockPath: string; readonly content: string }) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const text = yield* fs.readFileString(lock.lockPath).pipe(Effect.orElseSucceed(() => undefined))
    if (text === lock.content) yield* fs.remove(lock.lockPath, { force: true }).pipe(Effect.ignore)
  })
}
