/**
 * What a process file lock's holder record (`process-file-lock-holder.ts`) and a contender's
 * intent (`process-file-lock-intent.ts`) both use to judge whether the process they name is gone:
 * where a process id means something, which lock folder is there, and whether a process id still
 * names the process that wrote a file.
 */
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner'
import { isNotFound } from '../../platform/platform-file-errors'
import { OWNER_START_SLACK_MS } from '../node-host/node-desktop-instance-lock'
import { hostName } from '../platform/platform-info'

const PID_NAMESPACE_LINK = '/proc/self/ns/pid'
/** The namespace field of a system without pid namespaces. */
const NO_PID_NAMESPACES = '-'
const DECIMAL_RADIX = 10

/** Where a process id means something: a host, and on Linux a pid namespace on it. */
export interface HolderPlace {
  readonly host: string
  /** The `/proc/self/ns/pid` link target on Linux; `-` on a system without pid namespaces. */
  readonly pidNamespace: string
}

/**
 * This process's place; none on Linux when its pid namespace cannot be read. Its records and
 * intents then name no place (`?`), so no one judges them, and it judges no one else's.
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

/** A place as two record fields: host and pid namespace, URI-encoded to hold no space. */
export function placeFields(place: HolderPlace) {
  return `${encodeURIComponent(place.host)} ${encodeURIComponent(place.pidNamespace)}`
}

/** A record field as written; empty when it is not one this module wrote. */
function decodeField(field: string) {
  try {
    return decodeURIComponent(field)
  } catch {
    return ''
  }
}

/** Whether a record's host and pid namespace fields name `place`. */
export function namesPlace(
  host: string | undefined,
  pidNamespace: string | undefined,
  place: HolderPlace,
) {
  if (host === undefined || pidNamespace === undefined) return false
  return decodeField(host) === place.host && decodeField(pidNamespace) === place.pidNamespace
}

/** A record's process id field; null when it is not one. */
export function processIdField(field: string | undefined) {
  const pid = Number.parseInt(field ?? '', DECIMAL_RADIX)
  return Number.isInteger(pid) && pid > 0 ? pid : null
}

/** The lock folder there now: who it is (device, inode, birth time) and when it was made. */
export interface LockFolder {
  readonly identity: string
  readonly bornAt: number
}

/**
 * Which lock folder is at `directory`: its device, inode and birth time. None without a birth
 * time (Linux reports the epoch when `statx` has none): an inode alone is reused.
 */
export const lockFolderAt = (fs: FileSystem.FileSystem, directory: string) =>
  fs.stat(directory).pipe(
    Effect.map((info) => {
      const inode = Option.getOrUndefined(info.ino)
      const bornAt = Option.getOrUndefined(info.birthtime)?.getTime() ?? 0
      if (inode === undefined || !Number.isFinite(bornAt) || bornAt <= 0) return null
      const folder: LockFolder = {
        identity: `${String(info.dev)}:${String(inode)}:${String(bornAt)}`,
        bornAt,
      }
      return folder
    }),
    Effect.catchIf(isNotFound, () => Effect.succeed(null)),
  )

/**
 * Whether another process that wrote a file at `writtenAt` is gone: no such process, or another
 * process that took its id later. `knownLive` keeps the keys of those already judged live, so a
 * long wait reads no start time twice.
 */
export const otherProcessGone = (
  judge: LockHolderJudge,
  pid: number,
  writtenAt: number,
  knownLive: Set<string>,
  key: string,
) =>
  Effect.gen(function* () {
    if (!judge.isProcessAlive(pid)) return true
    if (knownLive.has(key)) return false
    const started = yield* judge.processStartedAt(pid)
    if (started !== null && started > writtenAt + OWNER_START_SLACK_MS) return true
    knownLive.add(key)
    return false
  })
