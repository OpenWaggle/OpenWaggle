import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type {
  BackgroundRepositoryCloneSnapshot,
  InspectCloneDestinationResult,
  RepositoryCloneErrorCode,
  RepositoryCloneProgress,
  RepositoryCloneProgressPhase,
  RepositoryCloneResult,
  StartBackgroundCloneResult,
} from '@shared/types/repository-clone'

/*
 * State, timers and snapshot publishing of the Host-side background repository clone tracker
 * (#702 story 67, modeled on T3 Code's ProjectCloneTracker). The lifecycle (start, retry, cancel,
 * dismiss, list-active) lives in `repository-clone-tracker.ts`.
 */

export const DONE_RETENTION_MS = 30_000
export const STALL_AFTER_MS = 20_000
export const COMPLETE_PERCENT = 100
const TERMINAL_PHASES = new Set<RepositoryCloneProgressPhase>(['done', 'failed', 'cancelled'])

export function isRunningClonePhase(phase: RepositoryCloneProgressPhase) {
  return !TERMINAL_PHASES.has(phase)
}

export interface PreparedBackgroundClone {
  readonly cloneId: string
  readonly displayName: string
  readonly remoteUrl: string
  readonly destinationPath: string
  readonly destinationKey: string
  readonly parentDirectory: string
  readonly folderName: string
  readonly repository: SourceControlRepositoryIdentity | null
  readonly inspect: InspectCloneDestinationResult
  readonly execute: (
    operationId: string,
    onProgress: (progress: RepositoryCloneProgress) => void,
  ) => Promise<RepositoryCloneResult>
}

export interface RepositoryCloneTrackerDependencies {
  readonly now?: () => number
  readonly doneRetentionMs?: number
  readonly stallAfterMs?: number
  readonly publishProgress: (progress: RepositoryCloneProgress) => void
  readonly cancelClone: (operationId: string) => boolean
  /** Drops a cancel the process never consumed, so a retry of the same id is not cancelled. */
  readonly forgetCancellation?: (operationId: string) => void
  readonly registerProject: (projectPath: string, parentDirectory: string) => Promise<string | null>
  readonly reinspectDestination?: (
    prepared: PreparedBackgroundClone,
  ) => Promise<InspectCloneDestinationResult>
}

export interface TrackedEntry {
  snapshot: BackgroundRepositoryCloneSnapshot
  readonly prepared: PreparedBackgroundClone
  stallTimer: ReturnType<typeof setTimeout> | null
  retentionTimer: ReturnType<typeof setTimeout> | null
}

export interface TrackerRuntime {
  readonly entries: Map<string, TrackedEntry>
  readonly deps: RepositoryCloneTrackerDependencies
  readonly now: () => number
  readonly doneRetentionMs: number
  readonly stallAfterMs: number
  sequence: number
}

export function failedStart(code: RepositoryCloneErrorCode, message: string) {
  const result: StartBackgroundCloneResult = { ok: false, code, message }
  return result
}

export function clearTimers(entry: TrackedEntry) {
  if (entry.stallTimer !== null) {
    clearTimeout(entry.stallTimer)
    entry.stallTimer = null
  }
  if (entry.retentionTimer !== null) {
    clearTimeout(entry.retentionTimer)
    entry.retentionTimer = null
  }
}

export function emitSnapshot(runtime: TrackerRuntime, snapshot: BackgroundRepositoryCloneSnapshot) {
  runtime.deps.publishProgress({
    operationId: snapshot.cloneId,
    phase: snapshot.phase,
    percent: snapshot.percent,
    message: snapshot.message,
    snapshot,
  })
}

export function updateEntry(
  runtime: TrackerRuntime,
  cloneId: string,
  patch: Partial<Omit<BackgroundRepositoryCloneSnapshot, 'cloneId' | 'sequence'>>,
) {
  const entry = runtime.entries.get(cloneId)
  if (entry === undefined) return null
  const next: BackgroundRepositoryCloneSnapshot = {
    ...entry.snapshot,
    ...patch,
    sequence: ++runtime.sequence,
  }
  entry.snapshot = next
  emitSnapshot(runtime, next)
  return next
}

export function armStallTimer(runtime: TrackerRuntime, entry: TrackedEntry) {
  if (entry.stallTimer !== null) {
    clearTimeout(entry.stallTimer)
    entry.stallTimer = null
  }
  if (runtime.stallAfterMs <= 0) return
  entry.stallTimer = setTimeout(() => {
    entry.stallTimer = null
    if (!isRunningClonePhase(entry.snapshot.phase)) return
    updateEntry(runtime, entry.snapshot.cloneId, { stalled: true })
  }, runtime.stallAfterMs)
}

export function scheduleDoneRetention(runtime: TrackerRuntime, entry: TrackedEntry) {
  if (entry.retentionTimer !== null) {
    clearTimeout(entry.retentionTimer)
    entry.retentionTimer = null
  }
  if (runtime.doneRetentionMs <= 0) return
  const { cloneId } = entry.snapshot
  entry.retentionTimer = setTimeout(() => {
    const current = runtime.entries.get(cloneId)
    if (current !== entry || current.snapshot.phase !== 'done') return
    clearTimers(current)
    runtime.entries.delete(cloneId)
  }, runtime.doneRetentionMs)
}

export function createSnapshot(
  runtime: TrackerRuntime,
  prepared: PreparedBackgroundClone,
  initial: {
    readonly destinationPath: string
    readonly phase: RepositoryCloneProgressPhase
    readonly percent: number | null
    readonly message: string
    readonly projectPath: string | null
    readonly endedAt: number | null
  },
) {
  const snapshot: BackgroundRepositoryCloneSnapshot = {
    cloneId: prepared.cloneId,
    displayName: prepared.displayName,
    remoteUrl: prepared.remoteUrl,
    destinationPath: initial.destinationPath,
    parentDirectory: prepared.parentDirectory,
    folderName: prepared.folderName,
    repository: prepared.repository,
    phase: initial.phase,
    percent: initial.percent,
    message: initial.message,
    stalled: false,
    error: null,
    errorCode: null,
    projectPath: initial.projectPath,
    startedAt: runtime.now(),
    endedAt: initial.endedAt,
    sequence: ++runtime.sequence,
  }
  return snapshot
}
