import type { TerminalKey } from '@shared/types/terminal'
import * as Effect from 'effect/Effect'
import { createLogger } from '../../logger'
import type {
  TerminalOwnershipJournalShape,
  TerminalRootRecord,
} from '../../ports/terminal-ownership-journal'
import type { LiveTerminalProcess, TerminalRecord } from './terminal-records'
import type { makeTerminalRuntime } from './terminal-runtime'

const logger = createLogger('terminal-ownership-roots')

type TerminalRuntime = Pick<
  ReturnType<typeof makeTerminalRuntime>,
  'records' | 'hasDetachedProcesses'
>

function rootOf(record: TerminalRecord, live: LiveTerminalProcess) {
  const identity = live.processIdentity
  return {
    ownerKey: record.ownerKey,
    terminalId: record.terminalId,
    workingPath: record.cwd,
    pid: live.pid,
    processIdentity: identity === null ? null : `${String(identity.pid)}@${identity.startedAt}`,
  } satisfies TerminalRootRecord
}

function sameRoot(left: TerminalRootRecord | undefined, right: TerminalRootRecord) {
  return (
    left !== undefined &&
    left.ownerKey === right.ownerKey &&
    left.terminalId === right.terminalId &&
    left.workingPath === right.workingPath &&
    left.pid === right.pid &&
    left.processIdentity === right.processIdentity
  )
}

function stillRuns(runtime: TerminalRuntime, record: TerminalRecord) {
  return record.live !== null || runtime.hasDetachedProcesses(record)
}

/** Whether a shell, or a process one started, may still run. */
export function hasLiveTerminalRecords(runtime: TerminalRuntime) {
  return [...runtime.records.values()].some((record) => stillRuns(runtime, record))
}

/**
 * The shells to record in the terminal journal (ADR 0079). A shell is recorded from its spawn
 * until it and everything it started are proven gone; a record that lost its shell but still
 * owns detached processes keeps its row. Returns the function to call when a record changes.
 */
export function makeTerminalRootTracker(
  runtime: () => TerminalRuntime,
  onRootsChanged: ((roots: readonly TerminalRootRecord[]) => void) | undefined,
) {
  const roots = new Map<TerminalKey, TerminalRootRecord>()
  return () => {
    if (onRootsChanged === undefined) return
    const current = runtime()
    let changed = false
    for (const record of current.records.values()) {
      if (record.live === null) continue
      const root = rootOf(record, record.live)
      if (sameRoot(roots.get(record.key), root)) continue
      roots.set(record.key, root)
      changed = true
    }
    for (const key of [...roots.keys()]) {
      const record = current.records.get(key)
      if (record !== undefined && stillRuns(current, record)) continue
      roots.delete(key)
      changed = true
    }
    if (changed) onRootsChanged([...roots.values()])
  }
}

/** How many times a drain writes again what failed before it gives up and lets the Host stop. */
const DRAIN_RETRIES = 3

/**
 * Writes the latest roots one at a time. A write that fails is logged and kept: the next change
 * replaces it, and a drain writes it again. The last write before a clean stop, which closes the
 * journal, matters most: a lost one would show the next Host terminals in doubt.
 */
export function makeTerminalJournalWriter(journal: TerminalOwnershipJournalShape) {
  let pending: readonly TerminalRootRecord[] | null = null
  let failed: readonly TerminalRootRecord[] | null = null
  let writing: Promise<void> | null = null
  const flush = () => {
    if (writing !== null || pending === null) return
    const roots = pending
    pending = null
    writing = Effect.runPromise(journal.record(roots))
      .catch((error: unknown) => {
        logger.warn('Recording the terminals this Host owns failed', {
          error: error instanceof Error ? error.message : String(error),
        })
        if (pending === null) failed = roots
      })
      .finally(() => {
        writing = null
        flush()
      })
  }
  /** Resolves once every write asked for so far has ended, writing a failed one again. */
  const drain = (retries = DRAIN_RETRIES): Promise<void> => {
    if (writing !== null) return writing.then(() => drain(retries))
    if (failed === null || retries === 0) return Promise.resolve()
    pending = failed
    failed = null
    flush()
    return drain(retries - 1)
  }
  return {
    write: (roots: readonly TerminalRootRecord[]) => {
      failed = null
      pending = roots
      flush()
    },
    drain: () => drain(),
  }
}
