/**
 * Who holds a process file lock (`process-file-lock.ts`), so a lock whose holder is gone is taken
 * over at once instead of after proper-lockfile's two-minute age rule. A Host killed while it held
 * `~/.openwaggle/mcp/migration.json.lock` made every next Host wait 30 s for it before listening.
 *
 * The holder writes `<target>.lock.holder` beside proper-lockfile's lock folder, once, in one step
 * (a temporary file renamed over it, so a holder killed while it writes leaves no empty record),
 * so its time is when the lock was taken. It holds:
 * - the holder's process id;
 * - the folder it is about: its device, inode and birth time. A folder made again later is born
 *   later, so a record a dead holder left never names a later holder's folder, even where the
 *   file system reuses the inode (ext4, tmpfs);
 * - where that process id means something: the host name and, on Linux, the pid namespace (the
 *   `/proc/self/ns/pid` link). `~/.openwaggle` can sit on a shared or NFS home, and a container
 *   sees other process ids, so only a record from this host and namespace is judged. A process
 *   that cannot read its namespace writes `?` for both, so its record is never judged;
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
 * when the folder has no birth time, and when the record is from another host or pid namespace or
 * names neither. A folder with no record about it (a holder killed between taking the lock and
 * writing its record, or a build before this one) is judged by the intents its contenders wrote
 * before trying (`process-file-lock-intent.ts`), unless a record from here names a live process:
 * two processes can read one folder's birth time differently, so that record may be the holder's.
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
 * the record, or the intents, unchanged, checks once more that the folder is the one it judged,
 * removes the folder and then the record or the intents, and the caller takes the lock afresh. That last check narrows the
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
import {
  lockFileUnchanged,
  readLockFile,
  type SeenLockFile,
  withTakeoverLock,
  writeFileInOneStep,
} from '../stale-lock-takeover'
import { abandonedIntents, type SeenIntent } from './process-file-lock-intent'
import {
  type LockFolder,
  type LockHolderJudge,
  lockFolderAt,
  namesPlace,
  otherProcessGone,
  placeFields,
  processIdField,
} from './process-file-lock-judge'

const HOLDER_SUFFIX = '.holder'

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
    const folder = yield* lockFolderAt(fs, lockDirectoryOf(targetPath))
    if (folder === null) return
    // `<pid> <folder> <host> <pid namespace> <token>`; a place this process cannot tell is `? ?`,
    // so the record keeps the lock held for every contender, which cannot judge it.
    const fields = place === null ? '? ?' : placeFields(place)
    const text = `${String(holder.pid)} ${folder.identity} ${fields} ${token}\n`
    yield* writeFileInOneStep(fs, holderFileOf(targetPath), text)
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

/** A record's fields, as `recordLockHolder` writes them. */
function recordFields(record: SeenLockFile) {
  return record.text.trim().split(' ')
}

/** The token of the holding a record is about; none in a record without one. */
function recordToken(record: SeenLockFile) {
  const [, , , , token] = recordFields(record)
  return token
}

/** The process a record names, and whether the record is about the lock folder there now. */
interface RecordedHolder {
  readonly pid: number
  readonly aboutFolder: boolean
}

/**
 * Whom a record names: `none` when it is not a record (empty, as a holder killed while writing it
 * left one before records were written in one step), `elsewhere` when it is from another host or
 * pid namespace or names neither, so its process id cannot be judged here, or its process.
 */
const recordedHolder = (record: SeenLockFile, folder: LockFolder, judge: LockHolderJudge) =>
  Effect.gen(function* () {
    const [pidField, identity, host, pidNamespace] = recordFields(record)
    const pid = processIdField(pidField)
    if (pid === null || identity === undefined) return 'none' as const
    const place = yield* judge.place
    if (place === null || !namesPlace(host, pidNamespace, place)) return 'elsewhere' as const
    const holder: RecordedHolder = { pid, aboutFolder: identity === folder.identity }
    return holder
  })

/**
 * Whether the recorded holder is gone: no such process, or another process that took its id
 * after the record. A record naming this process is gone unless it is this process's holding now.
 */
const holderGone = (
  pid: number,
  record: SeenLockFile,
  targetPath: string,
  judge: LockHolderJudge,
  knownLive: Set<string>,
) => {
  if (pid === judge.pid) {
    return Effect.succeed(heldInProcess.get(targetPath) !== recordToken(record))
  }
  const key = `${record.text}@${String(record.modifiedAt)}`
  return otherProcessGone(judge, pid, record.modifiedAt, knownLive, key)
}

/** An abandoned lock: its folder, and the record or the intents that tell it was abandoned. */
interface AbandonedLock {
  readonly folder: LockFolder
  readonly record: SeenLockFile | null
  readonly intents: readonly SeenIntent[]
}

/**
 * `targetPath`'s lock when it is abandoned: its record about the folder there names a process that
 * is gone, or it has none and its contenders' intents say its maker is gone. None when it is held
 * or cannot be judged.
 */
const abandonedLock = (
  fs: FileSystem.FileSystem,
  targetPath: string,
  judge: LockHolderJudge,
  knownLive: Set<string>,
  ownIntent: string | null,
) =>
  Effect.gen(function* () {
    const folder = yield* lockFolderAt(fs, lockDirectoryOf(targetPath))
    if (folder === null) return Option.none<AbandonedLock>()
    const record = yield* readLockFile(fs, holderFileOf(targetPath))
    const holder = Option.isSome(record)
      ? yield* recordedHolder(record.value, folder, judge)
      : ('none' as const)
    if (holder === 'elsewhere') return Option.none<AbandonedLock>()
    if (holder !== 'none' && Option.isSome(record)) {
      // A live recorded holder keeps the lock even when its record does not name the folder: two
      // processes can read one folder's birth time differently, so the record may be its own.
      if (!(yield* holderGone(holder.pid, record.value, targetPath, judge, knownLive))) {
        return Option.none<AbandonedLock>()
      }
      if (holder.aboutFolder) {
        return Option.some<AbandonedLock>({ folder, record: record.value, intents: [] })
      }
    }
    const intents = yield* abandonedIntents(fs, targetPath, folder, judge, knownLive, ownIntent)
    return Option.map(intents, (list) => {
      const abandoned: AbandonedLock = { folder, record: null, intents: list }
      return abandoned
    })
  })

/** Whether what `abandoned` was judged on is unchanged: its record or intents, and its folder. */
const stillAbandoned = (fs: FileSystem.FileSystem, targetPath: string, abandoned: AbandonedLock) =>
  Effect.gen(function* () {
    if (abandoned.record !== null) {
      if (!(yield* lockFileUnchanged(fs, holderFileOf(targetPath), abandoned.record))) return false
    }
    for (const intent of abandoned.intents) {
      if (!(yield* lockFileUnchanged(fs, intent.path, intent.seen))) return false
    }
    const folder = yield* lockFolderAt(fs, lockDirectoryOf(targetPath))
    return folder !== null && folder.identity === abandoned.folder.identity
  })

/**
 * Removes `targetPath`'s lock when it is abandoned, judged again under the takeover lock with what
 * it was judged on unchanged; true when it did, so the caller takes the lock again at once. Never
 * fails: a lock it cannot judge or remove stays for the age rule. `ownIntent` is the caller's own
 * intent (`process-file-lock-intent.ts`), which is not judged.
 */
export const takeOverAbandonedLock = (
  targetPath: string,
  judge: LockHolderJudge,
  knownLive: Set<string>,
  now: () => number,
  ownIntent: string | null = null,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const judged = abandonedLock(fs, targetPath, judge, knownLive, ownIntent)
    if (Option.isNone(yield* judged)) return false
    const directory = lockDirectoryOf(targetPath)
    const taken = yield* withTakeoverLock(
      fs,
      directory,
      now,
      Effect.gen(function* () {
        const abandoned = yield* judged
        if (Option.isNone(abandoned)) return false
        // Judging took time: a folder replaced since is another holder's and stays.
        if (!(yield* stillAbandoned(fs, targetPath, abandoned.value))) return false
        yield* fs.remove(directory, { recursive: true })
        if (abandoned.value.record !== null) yield* fs.remove(holderFileOf(targetPath))
        for (const intent of abandoned.value.intents) {
          yield* fs.remove(intent.path).pipe(Effect.ignore)
        }
        return true
      }),
    )
    return Option.getOrElse(taken, () => false)
  }).pipe(Effect.orElseSucceed(() => false))
