/**
 * Killing a Session Host that did not exit after a restart asked it to stop (ADR 0110). Process
 * ids are reused, so the kill needs proof that the process is this profile's Host: the Host's
 * process record names it, the live process has the recorded start time, and the profile's
 * ownership lock is still held. Otherwise it refuses and says why. A free lock needs no kill: the
 * Host gave up the profile, so a new one can start whatever is left of the old process.
 */
import type { SessionHostProcessRecord } from './session-host-process-record'

/**
 * `ps` gives the elapsed time to the second, and the Host and the client each read it once, so
 * two readings of one process differ by up to a second, plus the time `ps` took to answer.
 */
export const PROCESS_START_TOLERANCE_MS = 2_000
/** How long a killed process gets to be gone; SIGKILL cannot be caught, so this is generous. */
export const KILLED_HOST_EXIT_WAIT_MS = 5_000
const EXIT_POLL_INTERVAL_MS = 100

/** Why a restart did not kill the Host. */
export type SessionHostKillRefusal =
  /** No record: a Host from a version without one, or one that could not write it. */
  | 'no-record'
  /** The record names another Host than the one that was asked to stop. */
  | 'record-names-another-host'
  /** When the recorded process started could not be read. */
  | 'start-time-unreadable'
  /** The live process started at another time: its id now belongs to another process. */
  | 'process-id-reused'
  /** Whether the lock is held could not be read. */
  | 'lock-unreadable'
  /** The system refused the kill. */
  | 'kill-refused'

export type SessionHostKillOutcome =
  /** The process is gone, or no process owns the profile any more. */
  | { readonly state: 'exited'; readonly killed: boolean }
  | { readonly state: 'refused'; readonly reason: SessionHostKillRefusal }
  /** It was killed and is still there after `KILLED_HOST_EXIT_WAIT_MS`. */
  | { readonly state: 'still-running'; readonly processId: number }

export interface SessionHostKillDependencies {
  readonly readProcessRecord: () => Promise<SessionHostProcessRecord | null>
  readonly processExists: (processId: number) => boolean
  readonly readProcessStartTime: (processId: number) => Promise<number | null>
  /** Whether a process holds the profile's ownership lock, without taking it. */
  readonly isOwnershipLockHeld: () => boolean | Promise<boolean>
  /** Sends SIGKILL; throws as `process.kill` does. */
  readonly kill: (processId: number) => void
  readonly now: () => number
  readonly wait: (milliseconds: number) => Promise<void>
}

/** What the stopping Host was known as, to check the record against. */
export interface KnownHost {
  readonly hostInstanceId?: string
  readonly processId?: number
}

function recordNamesAnotherHost(record: SessionHostProcessRecord, known: KnownHost) {
  return (
    (known.hostInstanceId !== undefined && record.hostInstanceId !== known.hostInstanceId) ||
    (known.processId !== undefined && record.processId !== known.processId)
  )
}

async function lockHeld(dependencies: SessionHostKillDependencies) {
  try {
    return (await dependencies.isOwnershipLockHeld()) ? 'held' : 'free'
  } catch {
    return 'unreadable'
  }
}

/** Why the recorded process may not be killed, or undefined when it may. */
async function refusalFor(
  record: SessionHostProcessRecord,
  dependencies: SessionHostKillDependencies,
) {
  const startedAt = await dependencies.readProcessStartTime(record.processId)
  if (startedAt === null) return 'start-time-unreadable' satisfies SessionHostKillRefusal
  if (Math.abs(startedAt - record.processStartedAt) > PROCESS_START_TOLERANCE_MS) {
    return 'process-id-reused' satisfies SessionHostKillRefusal
  }
  return undefined
}

async function waitForExit(processId: number, dependencies: SessionHostKillDependencies) {
  const deadline = dependencies.now() + KILLED_HOST_EXIT_WAIT_MS
  while (dependencies.processExists(processId)) {
    if (dependencies.now() >= deadline) return false
    await dependencies.wait(EXIT_POLL_INTERVAL_MS)
  }
  return true
}

/** Kills the Host's recorded process when the record proves it is this profile's Host. */
export async function killRecordedSessionHost(
  known: KnownHost,
  dependencies: SessionHostKillDependencies,
) {
  const lock = await lockHeld(dependencies)
  if (lock === 'free') return { state: 'exited', killed: false } satisfies SessionHostKillOutcome
  if (lock === 'unreadable') {
    return { state: 'refused', reason: 'lock-unreadable' } satisfies SessionHostKillOutcome
  }
  const record = await dependencies.readProcessRecord()
  if (!record) return { state: 'refused', reason: 'no-record' } satisfies SessionHostKillOutcome
  if (recordNamesAnotherHost(record, known)) {
    return {
      state: 'refused',
      reason: 'record-names-another-host',
    } satisfies SessionHostKillOutcome
  }
  if (!dependencies.processExists(record.processId)) {
    return { state: 'exited', killed: false } satisfies SessionHostKillOutcome
  }
  const refusal = await refusalFor(record, dependencies)
  if (refusal !== undefined) {
    // It may have exited while it was checked; then there is nothing to refuse.
    return dependencies.processExists(record.processId)
      ? ({ state: 'refused', reason: refusal } satisfies SessionHostKillOutcome)
      : ({ state: 'exited', killed: false } satisfies SessionHostKillOutcome)
  }
  try {
    dependencies.kill(record.processId)
  } catch {
    if (dependencies.processExists(record.processId)) {
      return { state: 'refused', reason: 'kill-refused' } satisfies SessionHostKillOutcome
    }
  }
  return (await waitForExit(record.processId, dependencies))
    ? ({ state: 'exited', killed: true } satisfies SessionHostKillOutcome)
    : ({ state: 'still-running', processId: record.processId } satisfies SessionHostKillOutcome)
}
