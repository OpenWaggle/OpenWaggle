/**
 * A contender's intent to take a process file lock, so a lock whose holder was killed between
 * making proper-lockfile's folder and writing its record (`process-file-lock-holder.ts`) is still
 * judged, instead of waiting for the 120 s age rule.
 *
 * Before each try, a contender writes, or touches, `<target>.lock.intent-<token>` beside the lock
 * folder: `<pid> <host> <pid namespace> <token>`, written in one step (`writeFileInOneStep`). A
 * process that cannot tell its place writes `?` for both, so its intent is never judged. A try
 * whose intent is gone (swept, see below) writes it again, with the same token and text. It keeps
 * the intent while it holds the lock and removes it once it has released it, or given up. So the
 * process that made a lock folder had an intent dated in the folder's window, from
 * `INTENT_WINDOW_MS` before the folder's birth (a try touches its intent first, and a try takes
 * well under a second) to `INTENT_BIRTH_SLACK_MS` after it: a file system can date the folder's
 * birth from a coarser clock than the intent's time, up to a clock tick before it, or round both
 * to a second. A build before this one writes no intent.
 *
 * A lock folder with no record about it, and no record naming a live process, is abandoned when
 * the intents dated in its window, other than the judging call's own, name at least one process
 * and only processes that are gone, all on this host and pid namespace. A live process's intent in
 * the window keeps the lock held, as it may be the holder. A waiting contender touches its intent
 * at each try, so its intent leaves the window of a folder it did not make within a few tries.
 * Without an intent in the window (a build before this one made the folder), only the age rule
 * applies. A build before this one that makes a folder within the window after a contender died
 * writing its intent could be taken over: that needs a crash and a mixed-version race within the
 * same seconds.
 *
 * Intents of processes that are gone, and temporary files older than `TAKEOVER_LOCK_STALE_MS`,
 * are removed when a contender lists them and when a process takes the lock
 * (`sweepLeftIntents`), so a contender killed while it waited leaves nothing for long. An intent
 * that cannot be judged (`?` for its place, another host's, or not an intent) is removed when a
 * process takes the lock, once it is `UNJUDGED_INTENT_STALE_MS` old: no other process holds the
 * lock then, and a contender still waiting has dated its intent again at its last try. That
 * assumes no host's clock runs that far behind this one's and no waiting process is suspended
 * that long between two tries; one that is loses its intent, and its next try writes it again
 * before it can make the lock folder.
 *
 * An intent naming this process is judged by `liveIntents`, this module's own record. That assumes
 * one copy of the module per process, on its main thread: a worker thread or a second bundle that
 * took a lock would judge this copy's intents gone. Only the Electron main bundle (`index.js`,
 * which the MCP CLI runs too) and the Session Host's (`host-main.js`) include it, each in its own
 * process; no worker-thread entry or lazy module imports it.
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
/** How long after a lock folder's birth its maker's intent can be dated, by the file system. */
export const INTENT_BIRTH_SLACK_MS = 2000
/**
 * How old an intent no one can judge is before the process that takes the lock removes it: ten
 * times the lock's 120 s age rule, far past the longest wait between a contender's tries.
 */
export const UNJUDGED_INTENT_STALE_MS = 20 * 60_000
/** The place fields of a process that cannot tell its place: never judged. */
const UNKNOWN_PLACE_FIELDS = '? ?'
const INTENT_INFIX = '.lock.intent-'
const TEMPORARY_SUFFIX = '.tmp'

/**
 * The intents this process has written and not removed, by token, with their text: one naming this
 * process is live then.
 */
const liveIntents = new Map<string, string>()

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
    const fs = yield* FileSystem.FileSystem
    const token = globalThis.crypto.randomUUID()
    const fields = place === null ? UNKNOWN_PLACE_FIELDS : placeFields(place)
    const text = `${String(holder.pid)} ${fields} ${token}\n`
    liveIntents.set(token, text)
    return yield* writeFileInOneStep(fs, intentFileOf(targetPath, token), text).pipe(
      Effect.as(token),
      Effect.orElseSucceed(() => {
        liveIntents.delete(token)
        return null
      }),
    )
  })

/**
 * Dates this process's intent now, just before a try makes the lock folder, or writes it again in
 * one step when it is gone (another process swept it); best effort.
 */
export const touchLockIntent = (targetPath: string, token: string | null) =>
  Effect.gen(function* () {
    const text = token === null ? undefined : liveIntents.get(token)
    if (token === null || text === undefined) return
    const fs = yield* FileSystem.FileSystem
    const file = intentFileOf(targetPath, token)
    const now = new Date()
    yield* fs.utimes(file, now, now).pipe(Effect.catch(() => writeFileInOneStep(fs, file, text)))
  }).pipe(Effect.ignore)

/** Removes this process's intent: it released the lock, or gave up. */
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
  /** The others, the caller's own excepted; all of them when there is no folder. */
  readonly rest: readonly SeenIntent[]
}

/** Whether an intent written at `modifiedAt` is dated in the window of a folder born at `bornAt`. */
function datedInWindow(modifiedAt: number, bornAt: number) {
  return modifiedAt >= bornAt - INTENT_WINDOW_MS && modifiedAt <= bornAt + INTENT_BIRTH_SLACK_MS
}

/** The intents beside `targetPath`'s lock, and the temporary files a killed write left removed. */
const listIntents = (
  fs: FileSystem.FileSystem,
  targetPath: string,
  folder: LockFolder | null,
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
      const dated = folder !== null && datedInWindow(seen.value.modifiedAt, folder.bornAt)
      ;(dated ? inWindow : rest).push({ path: file, seen: seen.value })
    }
    const listed: ListedIntents = { inWindow, rest }
    return listed
  })

/**
 * The process an intent names, when the intent is from this host and pid namespace; null when it
 * cannot be judged here.
 */
const judgedIntent = (intent: SeenIntent, judge: Pick<LockHolderJudge, 'place'>) =>
  Effect.gen(function* () {
    const [pidField, host, pidNamespace, token] = intent.seen.text.trim().split(' ')
    const pid = processIdField(pidField)
    const place = yield* judge.place
    if (pid === null || token === undefined || place === null) return null
    if (!namesPlace(host, pidNamespace, place)) return null
    return { pid, token }
  })

/** Whether the process an intent names is gone; null when the intent cannot be judged here. */
const intentGone = (intent: SeenIntent, judge: LockHolderJudge, knownLive: Set<string>) =>
  Effect.gen(function* () {
    const named = yield* judgedIntent(intent, judge)
    if (named === null) return null
    if (named.pid === judge.pid) return !liveIntents.has(named.token)
    // Keyed by the text alone: touching an intent dates it again, the process stays the same.
    const { modifiedAt, text } = intent.seen
    return yield* otherProcessGone(judge, named.pid, modifiedAt, knownLive, text)
  })

/**
 * Removes the intents beside `targetPath`'s lock whose process no longer exists, those that
 * cannot be judged once they are `UNJUDGED_INTENT_STALE_MS` old, and old temporary files, once
 * this process holds the lock: a contender killed while it waited leaves them, and nothing else
 * would remove them without contention. Only a process id that names no process is judged here,
 * which reads no start time. Best effort.
 */
export const sweepLeftIntents = (
  targetPath: string,
  judge: Pick<LockHolderJudge, 'pid' | 'place' | 'isProcessAlive'>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const { rest } = yield* listIntents(fs, targetPath, null, null)
    for (const intent of rest) {
      const named = yield* judgedIntent(intent, judge)
      if (named === null) {
        const age = Date.now() - intent.seen.modifiedAt
        if (age >= UNJUDGED_INTENT_STALE_MS) yield* fs.remove(intent.path).pipe(Effect.ignore)
        continue
      }
      const gone =
        named.pid === judge.pid ? !liveIntents.has(named.token) : !judge.isProcessAlive(named.pid)
      if (gone) yield* fs.remove(intent.path).pipe(Effect.ignore)
    }
  }).pipe(Effect.ignore)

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
