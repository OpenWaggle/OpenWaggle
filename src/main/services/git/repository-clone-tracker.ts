import {
  CLONE_NO_LONGER_TRACKED_MESSAGE,
  type RepositoryCloneResult,
  type StartBackgroundCloneResult,
} from '@shared/types/repository-clone'
import {
  armStallTimer,
  clearTimers,
  COMPLETE_PERCENT,
  createSnapshot,
  DONE_RETENTION_MS,
  emitSnapshot,
  failedStart,
  isRunningClonePhase,
  type PreparedBackgroundClone,
  type RepositoryCloneTrackerDependencies,
  scheduleDoneRetention,
  STALL_AFTER_MS,
  type TrackedEntry,
  type TrackerRuntime,
  updateEntry,
} from './repository-clone-tracker-state'

export type { PreparedBackgroundClone, RepositoryCloneTrackerDependencies }

/*
 * Host-side background repository clone tracker (#702 story 67, modeled on T3 Code's
 * ProjectCloneTracker). Starts clones asynchronously, streams `repository-clone-progress`
 * snapshots through the Session Host event stream, detects stalled Git output, registers the
 * project cleanly once cloned, supports cancel / retry / dismiss / list-active for renderer
 * reconnects, and prunes completed snapshots after a short retention window.
 */

async function settleCloneOutcome(
  runtime: TrackerRuntime,
  entry: TrackedEntry,
  outcome: RepositoryCloneResult,
) {
  const { cloneId } = entry.snapshot
  if (!outcome.ok) {
    const cancelled = outcome.code === 'cancelled'
    updateEntry(runtime, cloneId, {
      phase: cancelled ? 'cancelled' : 'failed',
      stalled: false,
      error: cancelled ? null : outcome.message,
      errorCode: outcome.code,
      message: cancelled ? 'Clone cancelled.' : outcome.message,
      endedAt: runtime.now(),
    })
    return
  }
  const registered = await runtime.deps.registerProject(
    outcome.projectPath,
    entry.prepared.parentDirectory,
  )
  // A Cancel during that wait found no git to stop and was remembered; the clone is over.
  runtime.deps.forgetCancellation?.(cloneId)
  if (runtime.entries.get(cloneId) !== entry) return
  if (registered === null) {
    updateEntry(runtime, cloneId, {
      phase: 'failed',
      stalled: false,
      error:
        'The repository is ready on disk, but OpenWaggle could not save it as a project. Try again.',
      errorCode: 'unknown',
      message: 'Could not save cloned project.',
      endedAt: runtime.now(),
    })
    return
  }
  updateEntry(runtime, cloneId, {
    phase: 'done',
    percent: COMPLETE_PERCENT,
    stalled: false,
    error: null,
    errorCode: null,
    projectPath: registered,
    message: 'Repository cloned.',
    endedAt: runtime.now(),
  })
  scheduleDoneRetention(runtime, entry)
}

function launchEntry(runtime: TrackerRuntime, entry: TrackedEntry) {
  const { cloneId } = entry.snapshot
  armStallTimer(runtime, entry)
  void entry.prepared
    .execute(cloneId, (progress) => {
      if (runtime.entries.get(cloneId) !== entry || !isRunningClonePhase(entry.snapshot.phase)) {
        return
      }
      armStallTimer(runtime, entry)
      updateEntry(runtime, cloneId, {
        phase: progress.phase,
        percent: progress.percent,
        message: progress.message,
        stalled: false,
      })
    })
    .then(async (outcome) => {
      runtime.deps.forgetCancellation?.(cloneId)
      if (entry.stallTimer !== null) {
        clearTimeout(entry.stallTimer)
        entry.stallTimer = null
      }
      if (runtime.entries.get(cloneId) !== entry) return
      await settleCloneOutcome(runtime, entry, outcome)
    })
    .catch((cause: unknown) => {
      runtime.deps.forgetCancellation?.(cloneId)
      if (entry.stallTimer !== null) {
        clearTimeout(entry.stallTimer)
        entry.stallTimer = null
      }
      if (runtime.entries.get(cloneId) !== entry) return
      const message =
        cause instanceof Error && cause.message.trim().length > 0
          ? cause.message
          : 'Could not clone the repository. Try again.'
      updateEntry(runtime, cloneId, {
        phase: 'failed',
        stalled: false,
        error: message,
        errorCode: 'unknown',
        message,
        endedAt: runtime.now(),
      })
    })
}

function supersedeInactiveEntries(runtime: TrackerRuntime, prepared: PreparedBackgroundClone) {
  for (const existing of runtime.entries.values()) {
    const sameTarget =
      existing.prepared.destinationKey === prepared.destinationKey ||
      existing.snapshot.cloneId === prepared.cloneId
    if (sameTarget && isRunningClonePhase(existing.snapshot.phase)) {
      return failedStart('folder-exists', 'A clone into this folder is already in progress.')
    }
  }
  for (const [id, existing] of [...runtime.entries.entries()]) {
    if (existing.prepared.destinationKey === prepared.destinationKey || id === prepared.cloneId) {
      clearTimers(existing)
      runtime.entries.delete(id)
    }
  }
  return null
}

async function startTrackedClone(runtime: TrackerRuntime, prepared: PreparedBackgroundClone) {
  if (prepared.inspect.status === 'invalid') {
    return failedStart('invalid-destination', prepared.inspect.reason)
  }
  if (prepared.inspect.status === 'occupied') {
    return failedStart('folder-exists', prepared.inspect.reason)
  }
  const conflict = supersedeInactiveEntries(runtime, prepared)
  if (conflict !== null) return conflict

  if (prepared.inspect.status === 'existing-clone') {
    const registered = await runtime.deps.registerProject(
      prepared.inspect.fullPath,
      prepared.parentDirectory,
    )
    if (registered === null) {
      return failedStart(
        'unknown',
        'This clone is ready on disk, but OpenWaggle could not save it as a project. Try again.',
      )
    }
    const snapshot = createSnapshot(runtime, prepared, {
      destinationPath: registered,
      phase: 'done',
      percent: COMPLETE_PERCENT,
      message: 'Existing clone added as project.',
      projectPath: registered,
      endedAt: runtime.now(),
    })
    const entry: TrackedEntry = { snapshot, prepared, stallTimer: null, retentionTimer: null }
    runtime.entries.set(prepared.cloneId, entry)
    emitSnapshot(runtime, snapshot)
    scheduleDoneRetention(runtime, entry)
    const adoptedResult: StartBackgroundCloneResult = { ok: true, snapshot, adopted: true }
    return adoptedResult
  }

  const snapshot = createSnapshot(runtime, prepared, {
    destinationPath: prepared.destinationPath,
    phase: 'starting',
    percent: null,
    message: 'Starting clone…',
    projectPath: null,
    endedAt: null,
  })
  const entry: TrackedEntry = { snapshot, prepared, stallTimer: null, retentionTimer: null }
  runtime.entries.set(prepared.cloneId, entry)
  emitSnapshot(runtime, snapshot)
  launchEntry(runtime, entry)
  const startedResult: StartBackgroundCloneResult = { ok: true, snapshot }
  return startedResult
}

function isRetryablePhase(phase: TrackedEntry['snapshot']['phase']) {
  return phase === 'failed' || phase === 'cancelled'
}

async function retryTrackedClone(runtime: TrackerRuntime, cloneId: string) {
  const entry = runtime.entries.get(cloneId)
  if (entry === undefined) return failedStart('unknown', CLONE_NO_LONGER_TRACKED_MESSAGE)
  if (!isRetryablePhase(entry.snapshot.phase)) {
    return failedStart('folder-exists', 'Only failed or cancelled clones can be retried.')
  }
  if (runtime.deps.reinspectDestination !== undefined) {
    const inspected = await runtime.deps.reinspectDestination(entry.prepared)
    if (inspected.status === 'invalid') {
      return failedStart('invalid-destination', inspected.reason)
    }
    if (inspected.status === 'occupied') {
      return failedStart('folder-exists', inspected.reason)
    }
    // A second click may have restarted this clone while the folder was inspected.
    if (runtime.entries.get(cloneId) !== entry || !isRetryablePhase(entry.snapshot.phase)) {
      return failedStart('folder-exists', 'Only failed or cancelled clones can be retried.')
    }
  }
  clearTimers(entry)
  runtime.deps.forgetCancellation?.(cloneId)
  const next = updateEntry(runtime, cloneId, {
    phase: 'starting',
    percent: null,
    message: 'Starting clone…',
    stalled: false,
    error: null,
    errorCode: null,
    projectPath: null,
    startedAt: runtime.now(),
    endedAt: null,
  })
  if (next === null) return failedStart('unknown', CLONE_NO_LONGER_TRACKED_MESSAGE)
  launchEntry(runtime, entry)
  const retried: StartBackgroundCloneResult = { ok: true, snapshot: next }
  return retried
}

/** Creates an isolated background repository clone tracker instance. */
export function createRepositoryCloneTracker(deps: RepositoryCloneTrackerDependencies) {
  const runtime: TrackerRuntime = {
    entries: new Map<string, TrackedEntry>(),
    deps,
    now: deps.now ?? Date.now,
    doneRetentionMs: deps.doneRetentionMs ?? DONE_RETENTION_MS,
    stallAfterMs: deps.stallAfterMs ?? STALL_AFTER_MS,
    sequence: 0,
  }

  return {
    start: (prepared: PreparedBackgroundClone) => startTrackedClone(runtime, prepared),
    /** Whether this tracker holds the clone, in any phase. */
    has: (cloneId: string) => runtime.entries.has(cloneId),
    cancel: (operationId: string) => {
      const entry = runtime.entries.get(operationId)
      // A cancel for a clone that is not running is refused: the Git layer would remember it
      // and cancel the next clone that reuses the id (a retry).
      if (entry === undefined || !isRunningClonePhase(entry.snapshot.phase)) return false
      runtime.deps.cancelClone(operationId)
      if (entry.stallTimer !== null) {
        clearTimeout(entry.stallTimer)
        entry.stallTimer = null
      }
      return true
    },
    retry: (cloneId: string) => retryTrackedClone(runtime, cloneId),
    dismiss: (cloneId: string) => {
      const entry = runtime.entries.get(cloneId)
      if (entry === undefined) return false
      if (isRunningClonePhase(entry.snapshot.phase)) runtime.deps.cancelClone(cloneId)
      clearTimers(entry)
      runtime.entries.delete(cloneId)
      return true
    },
    listActive: () =>
      [...runtime.entries.values()]
        .map((entry) => entry.snapshot)
        .sort((left, right) => right.startedAt - left.startedAt),
    resetForTests: () => {
      for (const entry of runtime.entries.values()) clearTimers(entry)
      runtime.entries.clear()
      runtime.sequence = 0
    },
  }
}

export type RepositoryCloneTracker = ReturnType<typeof createRepositoryCloneTracker>
