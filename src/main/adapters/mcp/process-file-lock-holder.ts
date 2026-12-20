/**
 * Who holds a process file lock (`process-file-lock.ts`), so a lock whose holder is gone is taken
 * over at once instead of after proper-lockfile's two-minute age rule. A Host killed while it held
 * `~/.openwaggle/mcp/migration.json.lock` made every next Host wait 30 s for it before listening.
 *
 * The holder writes `<target>.lock.holder` beside proper-lockfile's lock folder, once, so its time
 * is when the lock was taken. It holds:
 * - the holder's process id;
 * - the folder it is about: its device, inode and birth time. A folder made again later is born
 *   later, so a record a dead holder left never names a later holder's folder, even where the
 *   file system reuses the inode (ext4, tmpfs);
 * - where that process id means something: the host name and, on Linux, the pid namespace (the
 *   `/proc/self/ns/pid` link). `~/.openwaggle` can sit on a shared or NFS home, and a container
 *   sees other process ids, so only a record from this host and namespace is judged;
 * - a random token, so the holder removes only its own record.
 *
 * Nothing is written inside the folder, and the folder's times are not used: proper-lockfile sets
 * its atime and mtime every 30 s, treats a change it did not make as a compromised lock, and every
 * change moves its ctime. A folder whose birth time cannot be read (no `statx` birth time on
 * Linux) has no identity, so no record is written for it.
 *
 * A lock is the recorded holder's while that process is alive and started before the record,
 * judged by its start time as the Node Host's lock judges its owner
 * (`node-desktop-instance-lock.ts`, `node-process-start-time.ts`). It is abandoned when the process
 * is gone, or when its id now names a process that started well after the record. Only
 * proper-lockfile's age rule applies when the holder is alive or its start time cannot be read,
 * when the lock has no record for its folder (a build before this one, a folder without a birth
 * time, or a holder between taking the lock and writing the record), and when the record is from
 * another host or pid namespace or names neither.
 *
 * The host is the host name (`os.hostname()`), which can change with the network: a macOS host
 * name can come from DHCP. A record written before a rename is then from another host, so a lock
 * its dead holder left waits for the age rule, as before this module. That is the safe direction:
 * a host name that changes only delays a takeover. A machine id (`/etc/machine-id`, macOS's
 * `IOPlatformUUID`) would not change, but macOS and Windows give it only through a child process
 * (`ioreg`, `reg query`), and cloned machines share it. Two hosts with one name on one shared
 * home are the unsafe direction, and only for a folder both see with the same device and inode.
 *
 * A takeover runs under `<lock>.takeover` (`stale-lock-takeover.ts`). It judges again there with
 * the record unchanged, checks once more that the folder is the one the record is about, removes
 * the folder and then the record, and the caller takes the lock afresh. That last check narrows the
 * race with proper-lockfile's own stale rule but cannot close it: a contender that does not take
 * `<lock>.takeover` (proper-lockfile's 120 s age rule, run inside `lockfile.lock`) can remove the
 * folder and make its own between the check and the removal. The removal then ends that lock
 * while its holder runs its change: the holder's next 30 s refresh reports the change as lost
 * (`ProcessFileLockLostError`), but a change that ends before that refresh is not reported, and
 * its release removes the folder this takeover made. Only a folder untouched for 120 s can be
 * removed by that rule, so this needs a holder dead for two minutes and two processes reaching it
 * within the same few milliseconds.
 */
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner'
import { isNotFound } from '../../platform/platform-file-errors'
import { OWNER_START_SLACK_MS } from '../node-host/node-desktop-instance-lock'
import { hostName } from '../platform/platform-info'
import {
  lockFileUnchanged,
  readLockFile,
  type SeenLockFile,
  withTakeoverLock,
} from '../stale-lock-takeover'

const HOLDER_SUFFIX = '.holder'
const DECIMAL_RADIX = 10
const PID_NAMESPACE_LINK = '/proc/self/ns/pid'
/** The namespace field of a system without pid namespaces. */
const NO_PID_NAMESPACES = '-'

/** proper-lockfile's lock folder for `targetPath`. */
function lockDirectoryOf(targetPath: string) {
  return `${targetPath}.lock`
}

function holderFileOf(targetPath: string) {
  return `${lockDirectoryOf(targetPath)}${HOLDER_SUFFIX}`
}

/**
 * The targets whose lock this process holds now, with the token of its record: a record naming
 * this process is live only then.
 */
const heldInProcess = new Map<string, string>()

/** Where a process id means something: a host, and on Linux a pid namespace on it. */
export interface HolderPlace {
  readonly host: string
  /** The `/proc/self/ns/pid` link target on Linux; `-` on a system without pid namespaces. */
  readonly pidNamespace: string
}

/**
 * This process's place; none on Linux when its pid namespace cannot be read, so its records are
 * never written and others' never judged.
 */
export const currentHolderPlace = (platform: NodeJS.Platform) =>
  Effect.gen(function* () {
    if (platform !== 'linux') {
      return { host: hostName(), pidNamespace: NO_PID_NAMESPACES } satisfies HolderPlace
    }
    const fs = yield* FileSystem.FileSystem
    const pidNamespace = yield* fs.readLink(PID_NAMESPACE_LINK)
    return { host: hostName(), pidNamespace } satisfies HolderPlace
  }).pipe(Effect.orElseSucceed(() => null))

export interface LockHolderJudge {
  readonly pid: number
  /** Where this process is (`currentHolderPlace`); null when that cannot be told. */
  readonly place: Effect.Effect<HolderPlace | null, never, FileSystem.FileSystem>
  /** `process.kill(pid, 0)` without the throw: whether a process id is alive. */
  readonly isProcessAlive: (pid: number) => boolean
  /** When a live process started, in epoch ms; `null` when that cannot be read. */
  readonly processStartedAt: (
    pid: number,
  ) => Effect.Effect<number | null, never, ChildProcessSpawner>
}

/**
 * Which lock folder a record is about: its device, inode and birth time. None without a birth
 * time (Linux reports the epoch when `statx` has none): an inode alone is reused.
 */
const folderIdentity = (fs: FileSystem.FileSystem, directory: string) =>
  fs.stat(directory).pipe(
    Effect.map((info) => {
      const inode = Option.getOrUndefined(info.ino)
      const born = Option.getOrUndefined(info.birthtime)?.getTime() ?? 0
      if (inode === undefined || !Number.isFinite(born) || born <= 0) return null
      return `${String(info.dev)}:${String(inode)}:${String(born)}`
    }),
    Effect.catchIf(isNotFound, () => Effect.succeed(null)),
  )

/**
 * A record: `<pid> <folder> <host> <pid namespace> <token>`, host and namespace URI-encoded to
 * hold no space.
 */
const recordText = (pid: number, identity: string, place: HolderPlace, token: string) =>
  `${String(pid)} ${identity} ${encodeURIComponent(place.host)} ${encodeURIComponent(place.pidNamespace)} ${token}\n`

/** Records `holder.pid` as the holder of `targetPath`'s lock, just taken; best effort. */
export const recordLockHolder = (
  targetPath: string,
  holder: Pick<LockHolderJudge, 'pid' | 'place'>,
) =>
  Effect.gen(function* () {
    const token = globalThis.crypto.randomUUID()
    heldInProcess.set(targetPath, token)
    const fs = yield* FileSystem.FileSystem
    const place = yield* holder.place
    if (place === null) return
    const identity = yield* folderIdentity(fs, lockDirectoryOf(targetPath))
    if (identity === null) return
    const text = recordText(holder.pid, identity, place, token)
    yield* fs.writeFileString(holderFileOf(targetPath), text)
  }).pipe(Effect.ignore)

/** Forgets that this process holds `targetPath`'s lock, lost to another: its record is left. */
export function dropLockHolderMark(targetPath: string) {
  heldInProcess.delete(targetPath)
}

/**
 * Removes this process's record before the lock is released, so no later holder's is removed: a
 * record with another token is left.
 */
export const forgetLockHolder = (targetPath: string) =>
  Effect.gen(function* () {
    const token = heldInProcess.get(targetPath)
    heldInProcess.delete(targetPath)
    const fs = yield* FileSystem.FileSystem
    const holderFile = holderFileOf(targetPath)
    const record = yield* readLockFile(fs, holderFile)
    if (Option.isNone(record) || recordToken(record.value) !== token) return
    yield* fs.remove(holderFile)
  }).pipe(Effect.ignore)

/** A record's fields, as `recordText` writes them. */
function recordFields(record: SeenLockFile) {
  return record.text.trim().split(' ')
}

/** The token of the holding a record is about; none in a record without one. */
function recordToken(record: SeenLockFile) {
  const [, , , , token] = recordFields(record)
  return token
}

/** Whether the lock folder there now is still the one `record` is about. */
const sameFolder = (fs: FileSystem.FileSystem, targetPath: string, record: SeenLockFile) =>
  Effect.map(folderIdentity(fs, lockDirectoryOf(targetPath)), (folder) => {
    const [, identity] = recordFields(record)
    return folder !== null && folder === identity
  })

/** A record field as written; empty when it is not one this module wrote. */
function decodeField(field: string) {
  try {
    return decodeURIComponent(field)
  } catch {
    return ''
  }
}

/**
 * The process a record names, when the record is about the lock folder there now and from this
 * process's host and pid namespace, so its process id names a process this one can see.
 */
const recordedHolder = (
  fs: FileSystem.FileSystem,
  targetPath: string,
  record: SeenLockFile,
  judge: LockHolderJudge,
) =>
  Effect.gen(function* () {
    const [pidText = '', , host, pidNamespace] = recordFields(record)
    const pid = Number.parseInt(pidText, DECIMAL_RADIX)
    if (!Number.isInteger(pid) || pid <= 0) return null
    const place = yield* judge.place
    if (place === null || host === undefined || pidNamespace === undefined) return null
    if (decodeField(host) !== place.host || decodeField(pidNamespace) !== place.pidNamespace) {
      return null
    }
    return (yield* sameFolder(fs, targetPath, record)) ? pid : null
  })

/**
 * Whether the recorded holder is gone: no such process, or another process that took its id
 * after the record. A record naming this process is gone unless it is this process's holding now.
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
    if (pid === judge.pid) return heldInProcess.get(targetPath) !== recordToken(record)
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
    const pid = yield* recordedHolder(fs, targetPath, record.value, judge)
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
        // Judging took time: a folder replaced since is another holder's and stays.
        if (!(yield* sameFolder(fs, targetPath, record.value))) return false
        yield* fs.remove(directory, { recursive: true })
        yield* fs.remove(holderFile)
        return true
      }),
    )
    return Option.getOrElse(taken, () => false)
  }).pipe(Effect.orElseSucceed(() => false))
