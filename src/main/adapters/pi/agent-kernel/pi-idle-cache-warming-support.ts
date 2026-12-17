import type { AgentSession } from '@earendil-works/pi-coding-agent'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Stream from 'effect/Stream'
import { runPlatformEffect } from '../../../platform/platform-services'
import { untilAborted } from '../until-aborted'
import type { IdleCompactionPlan } from './pi-idle-compaction'
import { fileModifiedMs, fileSizeBytes } from '../../../platform/platform-file-errors'

interface PiFileState {
  readonly size: number
  readonly mtimeMs: number
}

export interface WarmingSession {
  readonly session: AgentSession
  readonly settledAt: number
  /** The Pi file as the Run, then this session's own refreshes, left it. */
  fileState: PiFileState | null
  /** Set once a check found that another writer changed the Pi file; it stays set. */
  changedElsewhere: boolean
  /** Set when the warming session ended: it writes nothing after that. */
  ended: boolean
  /** The read of the file state after this session's own last refresh, while it runs. */
  ownWrite?: Promise<void>
  /** Stops watching the Pi file for writes by another process. */
  readonly stopWatching: AbortController
  /** Set when the session is kept to compute an idle compaction, not to warm the cache. */
  readonly compaction?: {
    readonly plan: IdleCompactionPlan
    readonly abort: AbortController
    cancelTimer?: () => void
  }
}

export function piFileState(file: string | undefined) {
  if (!file) return Promise.resolve(null)
  return runPlatformEffect(
    FileSystem.FileSystem.use((fs) => fs.stat(file)).pipe(
      Effect.map((info) => ({
        size: fileSizeBytes(info),
        mtimeMs: fileModifiedMs(info),
      })),
      Effect.orElseSucceed(() => null),
    ),
  )
}

function sameFileState(current: PiFileState | null, left: PiFileState | null) {
  if (!current || !left) return current === left
  return current.size === left.size && current.mtimeMs === left.mtimeMs
}

/**
 * Whether another writer, such as `pi --resume`, continued the Session: the file is read again
 * and compared with what this session left. A refresh would then be parented on this session's
 * stale leaf and become the file's last entry, so the next resume would continue the old branch,
 * and the prompt it keeps warm is no longer the one the Session will send. Once found, it stays
 * found, so the synchronous write guard can refuse the next refresh.
 */
export async function checkFileChangedElsewhere(warming: WarmingSession) {
  if (warming.changedElsewhere) return true
  // The session's own refresh is part of what it left, once its state is read.
  await warming.ownWrite
  const current = await piFileState(warming.session.sessionFile)
  if (warming.ownWrite) return warming.changedElsewhere
  if (!sameFileState(current, warming.fileState)) warming.changedElsewhere = true
  return warming.changedElsewhere
}

/** Records a refresh this session wrote, reading the file state it left. */
function recordOwnWrite(warming: WarmingSession) {
  const write = piFileState(warming.session.sessionFile).then((state) => {
    warming.fileState = state
  })
  const pending = write.finally(() => {
    if (warming.ownWrite === pending) delete warming.ownWrite
  })
  warming.ownWrite = pending
}

/**
 * Keeps a Run's Pi session after it settled. Its refreshes are refused, and `end` called, once
 * another writer continued the Session: Pi writes synchronously, so the guard answers from what
 * the checks and the watch found.
 */
export function keptWarmingSession(
  kept: Pick<WarmingSession, 'session' | 'settledAt' | 'fileState' | 'compaction'>,
  end: () => void,
) {
  const warming: WarmingSession = {
    ...kept,
    changedElsewhere: false,
    ended: false,
    stopWatching: new AbortController(),
  }
  const manager = warming.session.sessionManager
  const appendUsage = manager.appendUsage.bind(manager)
  manager.appendUsage = (...args) => {
    if (warming.ended || warming.changedElsewhere) {
      end()
      // Pi's warmer treats a failed refresh as best effort and records nothing.
      throw new Error('The Pi session file changed outside its warming session.')
    }
    const entry = appendUsage(...args)
    recordOwnWrite(warming)
    return entry
  }
  watchForOtherWriters(warming, end)
  return warming
}

/**
 * Watches the Pi file while the session warms, so a write by another process is found as it
 * happens, not only at the next check: the synchronous write guard has no time to read the file.
 * Each change, and the start of the watch, read the file again.
 */
function watchForOtherWriters(warming: WarmingSession, onChanged: () => void) {
  const file = warming.session.sessionFile
  if (!file) return
  const check = () => {
    void checkFileChangedElsewhere(warming).then((changed) => {
      if (changed) onChanged()
    })
  }
  const watching = FileSystem.FileSystem.use((fs) =>
    fs.watch(file, { onReady: check }).pipe(
      Stream.interruptWhen(untilAborted(warming.stopWatching.signal)),
      Stream.runForEach(() => Effect.sync(check)),
    ),
  )
  // A file that cannot be watched is still read at every check and by the poll.
  void runPlatformEffect(watching).catch(() => undefined)
}

export interface IdleCacheWarmingClock {
  readonly now: () => number
  /** Calls `tick` every `ms` until the returned function is called. */
  readonly every: (ms: number, tick: () => void) => () => void
  /** Calls `run` once after `ms` unless the returned function is called first. */
  readonly after: (ms: number, run: () => void) => () => void
}

export interface IdleCacheWarmingOptions {
  readonly clock?: IdleCacheWarmingClock
  /** Warming sessions kept at once; the longest-settled one ends first. */
  readonly maxSessions?: number
  /** Pi's own idle limit is 30 minutes; this bounds a warming session if Pi never stops. */
  readonly maxIdleMs?: number
  /** How often to check whether Pi has stopped warming. */
  readonly pollMs?: number
}

export const DEFAULT_MAX_SESSIONS = 8
export const DEFAULT_MAX_IDLE_MS = 31 * 60_000
export const DEFAULT_POLL_MS = 15_000

export const systemClock: IdleCacheWarmingClock = {
  now: () => Date.now(),
  every: (ms, tick) => {
    const handle = setInterval(tick, ms)
    handle.unref()
    return () => clearInterval(handle)
  },
  after: (ms, run) => {
    const handle = setTimeout(run, ms)
    handle.unref()
    return () => clearTimeout(handle)
  },
}

/** Pi stops warming when a Run settles unless warming between runs, so its status is enough. */
export function isWarming(session: AgentSession) {
  const status = session.cacheWarmingStatus
  return status !== undefined && status.state !== 'inactive'
}

export interface SettledRun {
  readonly aborted: boolean
}
