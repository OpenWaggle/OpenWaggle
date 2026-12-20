/**
 * A contender's intent to take a process file lock, so a lock whose holder was killed between
 * making proper-lockfile's folder and writing its record (`process-file-lock-holder.ts`) is still
 * judged, instead of waiting for the 120 s age rule.
 *
 * Before each try, a contender writes, or touches, `<target>.lock.intent-<token>` beside the lock
 * folder: `<pid> <host> <pid namespace> <token>`, written in one step (`writeFileInOneStep`). It
 * removes it once it holds the lock and its record is written, or once it gives up. So the
 * process that made a lock folder had an intent dated no later than the folder's birth, and no
 * earlier than `INTENT_WINDOW_MS` before it (a try touches its intent first, and one call's tries
 * take a few seconds at most), unless it is a build before this one.
 *
 * A lock folder with no record about it is abandoned when the intents dated in that window, other
 * than the judging call's own, name at least one process and only processes that are gone, all on
 * this host and pid namespace. A live contender's intent in the window keeps it held, as it may be
 * the holder that has not written its record yet. Without such an intent (a build before this one
 * made the folder), only the age rule applies. A build before this one that makes a folder within
 * the window after a contender died writing its intent could be taken over: that needs a crash
 * and a mixed-version race within the same seconds.
 *
 * Intents of processes that are gone, and temporary files older than `TAKEOVER_LOCK_STALE_MS`,
 * are removed when a contender lists them.
 */
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import { platformPath } from '../../platform/platform-services'
import {
  readLockFile,
  type SeenLockFile,
  TAKEOVER_LOCK_STALE_MS,
  writeFileInOneStep,
} from '../stale-lock-takeover'
import {
  type LockFolder,
  type LockHolderJudge,
  namesPlace,
  otherProcessGone,
  placeFields,
  processIdField,
} from './process-file-lock-judge'

/** How long before a lock folder's birth its maker's intent can be dated. */
export const INTENT_WINDOW_MS = 10_000
const INTENT_INFIX = '.lock.intent-'
const TEMPORARY_SUFFIX = '.tmp'

/** The intents this process has written and not removed: one naming this process is live then. */
const liveIntents = new Set<string>()

function intentFileOf(targetPath: string, token: string) {
  return `${targetPath}${INTENT_INFIX}${token}`
}

/**
 * Writes this process's intent to take `targetPath`'s lock; its token, or null when none was
 * written (no place to name, or the write failed), which leaves only the age rule for a lock this
 * try makes and does not record.
 */
export const writeLockIntent = (
  targetPath: string,
  holder: Pick<LockHolderJudge, 'pid' | 'place'>,
) =>
  Effect.gen(function* () {
    const place = yield* holder.place
    if (place === null) return null
    const fs = yield* FileSystem.FileSystem
    const token = globalThis.crypto.randomUUID()
    liveIntents.add(token)
    const text = `${String(holder.pid)} ${placeFields(place)} ${token}\n`
    return yield* writeFileInOneStep(fs, intentFileOf(targetPath, token), text).pipe(
      Effect.as(token),
      Effect.orElseSucceed(() => {
        liveIntents.delete(token)
        return null
      }),
    )
  })

/** Dates this process's intent now, just before a try makes the lock folder; best effort. */
export const touchLockIntent = (targetPath: string, token: string | null) =>
  Effect.gen(function* () {
    if (token === null) return
    const fs = yield* FileSystem.FileSystem
    const now = new Date()
    yield* fs.utimes(intentFileOf(targetPath, token), now, now)
  }).pipe(Effect.ignore)

/** Removes this process's intent: it holds the lock with its record written, or gave up. */
export const removeLockIntent = (targetPath: string, token: string | null) =>
  Effect.gen(function* () {
    if (token === null) return
    liveIntents.delete(token)
    const fs = yield* FileSystem.FileSystem
    yield* fs.remove(intentFileOf(targetPath, token))
  }).pipe(Effect.ignore)

/** An intent file as a contender read it. */
export interface SeenIntent {
  readonly path: string
  readonly seen: SeenLockFile
}

interface ListedIntents {
  /** Those dated in `folder`'s window, other than the caller's own. */
  readonly inWindow: readonly SeenIntent[]
  /** The others. */
  readonly rest: readonly SeenIntent[]
}

/** The intents beside `targetPath`'s lock, and the temporary files a killed write left removed. */
const listIntents = (
  fs: FileSystem.FileSystem,
  targetPath: string,
  folder: LockFolder,
  ownToken: string | null,
) =>
  Effect.gen(function* () {
    const path = platformPath()
    const directory = path.dirname(targetPath)
    const prefix = `${path.basename(targetPath)}.lock.`
    const intentPrefix = `${path.basename(targetPath)}${INTENT_INFIX}`
    const inWindow: SeenIntent[] = []
    const rest: SeenIntent[] = []
    for (const name of yield* fs.readDirectory(directory)) {
      if (!name.startsWith(prefix)) continue
      const file = path.join(directory, name)
      const seen = yield* readLockFile(fs, file)
      if (Option.isNone(seen)) continue
      if (name.endsWith(TEMPORARY_SUFFIX)) {
        if (Date.now() - seen.value.modifiedAt >= TAKEOVER_LOCK_STALE_MS) {
          yield* fs.remove(file).pipe(Effect.ignore)
        }
        continue
      }
      if (!name.startsWith(intentPrefix) || name === `${intentPrefix}${ownToken ?? ''}`) continue
      const { modifiedAt } = seen.value
      const dated = modifiedAt <= folder.bornAt && modifiedAt >= folder.bornAt - INTENT_WINDOW_MS
      ;(dated ? inWindow : rest).push({ path: file, seen: seen.value })
    }
    const listed: ListedIntents = { inWindow, rest }
    return listed
  })

/** Whether the process an intent names is gone; null when the intent cannot be judged here. */
const intentGone = (intent: SeenIntent, judge: LockHolderJudge, knownLive: Set<string>) =>
  Effect.gen(function* () {
    const [pidField, host, pidNamespace, token] = intent.seen.text.trim().split(' ')
    const pid = processIdField(pidField)
    const place = yield* judge.place
    if (pid === null || token === undefined || place === null) return null
    if (!namesPlace(host, pidNamespace, place)) return null
    if (pid === judge.pid) return !liveIntents.has(token)
    // Keyed by the text alone: touching an intent dates it again, the process stays the same.
    return yield* otherProcessGone(judge, pid, intent.seen.modifiedAt, knownLive, intent.seen.text)
  })

/**
 * The intents that tell a lock folder with no record about it was abandoned: those dated in its
 * window, other than `ownToken`'s, when there is one and every process they name is gone. None
 * when one cannot be judged or names a live process. Intents outside the window whose process is
 * gone are removed.
 */
export const abandonedIntents = (
  fs: FileSystem.FileSystem,
  targetPath: string,
  folder: LockFolder,
  judge: LockHolderJudge,
  knownLive: Set<string>,
  ownToken: string | null,
) =>
  Effect.gen(function* () {
    const { inWindow, rest } = yield* listIntents(fs, targetPath, folder, ownToken)
    for (const intent of rest) {
      if ((yield* intentGone(intent, judge, knownLive)) === true) {
        yield* fs.remove(intent.path).pipe(Effect.ignore)
      }
    }
    if (inWindow.length === 0) return Option.none<readonly SeenIntent[]>()
    for (const intent of inWindow) {
      if ((yield* intentGone(intent, judge, knownLive)) !== true) {
        return Option.none<readonly SeenIntent[]>()
      }
    }
    return Option.some<readonly SeenIntent[]>(inWindow)
  })
