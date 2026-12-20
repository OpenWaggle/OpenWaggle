/**
 * Who holds a process file lock (`process-file-lock.ts`), so a lock whose holder is gone is taken
 * over at once instead of after proper-lockfile's two-minute age rule. A Host killed while it held
 * `~/.openwaggle/mcp/migration.json.lock` made every next Host wait 30 s for it before listening.
 *
 * The holder writes `<target>.lock.holder` beside proper-lockfile's lock folder: its process id,
 * and the folder's inode and birth time, so a record a dead holder left never names the folder a
 * later holder made. The record is written once, so its time is when the lock was taken. Nothing
 * is written inside the folder: proper-lockfile refreshes the folder's mtime and treats a change it
 * did not make as a compromised lock.
 *
 * A lock is the recorded holder's while that process is alive and started before the record,
 * judged by its start time as the Node Host's lock judges its owner
 * (`node-desktop-instance-lock.ts`, `node-process-start-time.ts`). It is abandoned when the process
 * is gone, or when its id now names a process that started well after the record. When the holder
 * is alive, or its start time cannot be read, or the lock has no record for its folder (a build
 * before this one, or a holder between taking the lock and writing the record), only
 * proper-lockfile's age rule applies.
 *
 * A takeover runs under `<lock>.takeover` (`stale-lock-takeover.ts`) and judges again there with
 * the record unchanged, removes the folder and then the record, and the caller takes the lock
 * afresh.
 */
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner'
import { isNotFound } from '../../platform/platform-file-errors'
import { OWNER_START_SLACK_MS } from '../node-host/node-desktop-instance-lock'
import {
  lockFileUnchanged,
  readLockFile,
  type SeenLockFile,
  withTakeoverLock,
} from '../stale-lock-takeover'

const HOLDER_SUFFIX = '.holder'
const DECIMAL_RADIX = 10

/** proper-lockfile's lock folder for `targetPath`. */
function lockDirectoryOf(targetPath: string) {
  return `${targetPath}.lock`
}

function holderFileOf(targetPath: string) {
  return `${lockDirectoryOf(targetPath)}${HOLDER_SUFFIX}`
}

/** The targets whose lock this process holds now: a record naming this process is live only then. */
const heldInProcess = new Set<string>()

export interface LockHolderJudge {
  readonly pid: number
  /** `process.kill(pid, 0)` without the throw: whether a process id is alive. */
  readonly isProcessAlive: (pid: number) => boolean
  /** When a live process started, in epoch ms; `null` when that cannot be read. */
  readonly processStartedAt: (
    pid: number,
  ) => Effect.Effect<number | null, never, ChildProcessSpawner>
}

/** Which lock folder a record is about: its inode, and its birth time where the system has one. */
const folderIdentity = (fs: FileSystem.FileSystem, directory: string) =>
  fs.stat(directory).pipe(
    Effect.map((info) => {
      const inode = Option.getOrUndefined(info.ino)
      const born = Option.getOrUndefined(info.birthtime)?.getTime() ?? 0
      return inode === undefined ? null : `${String(inode)}:${String(born)}`
    }),
    Effect.catchIf(isNotFound, () => Effect.succeed(null)),
  )

/** Records this process as the holder of `targetPath`'s lock, just taken; best effort. */
export const recordLockHolder = (targetPath: string, pid: number) =>
  Effect.gen(function* () {
    heldInProcess.add(targetPath)
    const fs = yield* FileSystem.FileSystem
    const identity = yield* folderIdentity(fs, lockDirectoryOf(targetPath))
    if (identity === null) return
    yield* fs.writeFileString(holderFileOf(targetPath), `${String(pid)} ${identity}\n`)
  }).pipe(Effect.ignore)

/** Removes this process's record before the lock is released, so no later holder's is removed. */
export const forgetLockHolder = (targetPath: string) =>
  Effect.gen(function* () {
    heldInProcess.delete(targetPath)
    const fs = yield* FileSystem.FileSystem
    yield* fs.remove(holderFileOf(targetPath))
  }).pipe(Effect.ignore)

/** The process a record names, when it is about the lock folder there now. */
const recordedHolder = (fs: FileSystem.FileSystem, targetPath: string, record: SeenLockFile) =>
  Effect.gen(function* () {
    const [pidText = '', identity = ''] = record.text.trim().split(' ')
    const pid = Number.parseInt(pidText, DECIMAL_RADIX)
    if (!Number.isInteger(pid) || pid <= 0) return null
    const folder = yield* folderIdentity(fs, lockDirectoryOf(targetPath))
    return folder !== null && folder === identity ? pid : null
  })

/**
 * Whether the recorded holder is gone: no such process, or another process that took its id
 * after the record. A record naming this process is gone unless this process holds the lock.
 * `knownLive` keeps the records already judged live, so a long wait reads no start time twice.
 */
const holderGone = (
  pid: number,
  record: SeenLockFile,
  targetPath: string,
  judge: LockHolderJudge,
  knownLive: Set<string>,
) =>
  Effect.gen(function* () {
    if (pid === judge.pid) return !heldInProcess.has(targetPath)
    if (!judge.isProcessAlive(pid)) return true
    const key = `${record.text}@${String(record.modifiedAt)}`
    if (knownLive.has(key)) return false
    const started = yield* judge.processStartedAt(pid)
    if (started !== null && started > record.modifiedAt + OWNER_START_SLACK_MS) return true
    knownLive.add(key)
    return false
  })

/** The record of an abandoned lock: one whose recorded holder is gone. None when it is held. */
const abandonedRecord = (
  fs: FileSystem.FileSystem,
  targetPath: string,
  judge: LockHolderJudge,
  knownLive: Set<string>,
) =>
  Effect.gen(function* () {
    const record = yield* readLockFile(fs, holderFileOf(targetPath))
    if (Option.isNone(record)) return Option.none<SeenLockFile>()
    const pid = yield* recordedHolder(fs, targetPath, record.value)
    if (pid === null) return Option.none<SeenLockFile>()
    return (yield* holderGone(pid, record.value, targetPath, judge, knownLive))
      ? record
      : Option.none<SeenLockFile>()
  })

/**
 * Removes `targetPath`'s lock when its recorded holder is gone, judged again under the takeover
 * lock with the record unchanged; true when it did, so the caller takes the lock again at once.
 * Never fails: a lock it cannot judge or remove stays for the age rule.
 */
export const takeOverAbandonedLock = (
  targetPath: string,
  judge: LockHolderJudge,
  knownLive: Set<string>,
  now: () => number,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    if (Option.isNone(yield* abandonedRecord(fs, targetPath, judge, knownLive))) return false
    const directory = lockDirectoryOf(targetPath)
    const taken = yield* withTakeoverLock(
      fs,
      directory,
      now,
      Effect.gen(function* () {
        const record = yield* abandonedRecord(fs, targetPath, judge, knownLive)
        if (Option.isNone(record)) return false
        const holderFile = holderFileOf(targetPath)
        if (!(yield* lockFileUnchanged(fs, holderFile, record.value))) return false
        yield* fs.remove(directory, { recursive: true })
        yield* fs.remove(holderFile)
        return true
      }),
    )
    return Option.getOrElse(taken, () => false)
  }).pipe(Effect.orElseSucceed(() => false))
