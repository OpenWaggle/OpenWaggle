import {
  type BackgroundRepositoryCloneSnapshot,
  CLONE_NO_LONGER_TRACKED_MESSAGE,
  type ListActiveBackgroundClonesResult,
  type RepositoryCloneProgress,
  type RepositoryCloneProgressPhase,
  type StartBackgroundCloneResult,
} from '@shared/types/repository-clone'
import { create } from 'zustand'
import { api } from '@/shared/lib/ipc'

const TERMINAL_PHASES = new Set<RepositoryCloneProgressPhase>(['done', 'failed', 'cancelled'])

export function isBackgroundCloneRunning(phase: RepositoryCloneProgressPhase) {
  return !TERMINAL_PHASES.has(phase)
}

function normalizePath(value: string) {
  return value.trim().replace(/[/\\]+$/u, '')
}

function sortClones(clones: readonly BackgroundRepositoryCloneSnapshot[]) {
  return [...clones].sort((left, right) => right.startedAt - left.startedAt)
}

function isActiveCloneList(value: unknown): value is ListActiveBackgroundClonesResult {
  return (
    typeof value === 'object' && value !== null && 'clones' in value && Array.isArray(value.clones)
  )
}

function isStartResult(value: unknown): value is StartBackgroundCloneResult {
  return (
    typeof value === 'object' && value !== null && 'ok' in value && typeof value.ok === 'boolean'
  )
}

/** Finds a tracked background clone matching `projectPath` (destination or registered path). */
export function findProjectClone(
  clones: readonly BackgroundRepositoryCloneSnapshot[],
  projectPath: string | null | undefined,
) {
  if (!projectPath) return null
  const normalized = normalizePath(projectPath)
  if (normalized.length === 0) return null
  return (
    clones.find(
      (clone) =>
        normalizePath(clone.destinationPath) === normalized ||
        (clone.projectPath !== null && normalizePath(clone.projectPath) === normalized),
    ) ?? null
  )
}

export interface ReconciledClones {
  readonly dropped: readonly BackgroundRepositoryCloneSnapshot[]
  readonly finished: readonly BackgroundRepositoryCloneSnapshot[]
}

const NOTHING_RECONCILED: ReconciledClones = { dropped: [], finished: [] }

interface ProjectCloneState {
  readonly clones: readonly BackgroundRepositoryCloneSnapshot[]
  readonly hydrated: boolean
  readonly dialogOpen: boolean
  readonly openDialog: () => void
  readonly closeDialog: () => void
  readonly hydrate: () => Promise<void>
  /**
   * Reads the Host's clones again after missed events. Returns the clones the window held as
   * running that the Host no longer knows (`dropped`) or now lists as done (`finished`): the events
   * that would have told the window about them were missed.
   */
  readonly reconcile: () => Promise<ReconciledClones>
  readonly upsertSnapshot: (snapshot: BackgroundRepositoryCloneSnapshot) => void
  readonly applyProgress: (progress: RepositoryCloneProgress) => void
  readonly cancelClone: (cloneId: string) => Promise<void>
  readonly retryClone: (cloneId: string) => Promise<StartBackgroundCloneResult>
  readonly dismissClone: (cloneId: string) => Promise<void>
  readonly resetForTests: () => void
}

function upsertInList(
  current: readonly BackgroundRepositoryCloneSnapshot[],
  incoming: BackgroundRepositoryCloneSnapshot,
) {
  const existing = current.find((item) => item.cloneId === incoming.cloneId)
  if (existing !== undefined && incoming.sequence < existing.sequence) {
    return current
  }
  const without = current.filter((item) => item.cloneId !== incoming.cloneId)
  return sortClones([incoming, ...without])
}

export const useProjectCloneStore = create<ProjectCloneState>((set, get) => ({
  clones: [],
  hydrated: false,
  dialogOpen: false,

  openDialog() {
    set({ dialogOpen: true })
  },

  closeDialog() {
    if (get().dialogOpen) set({ dialogOpen: false })
  },

  async hydrate() {
    await get().reconcile()
    set({ hydrated: true })
  },

  async reconcile() {
    if (!('repositoryClone' in api)) return NOTHING_RECONCILED
    // Only a clone this window already held can be missing from the answer: one started while the
    // request was in flight is not in the Host's list yet.
    const askedWhileRunning = new Set(
      get()
        .clones.filter((item) => isBackgroundCloneRunning(item.phase))
        .map((item) => item.cloneId),
    )
    try {
      const result = await api.repositoryClone({ action: 'list-active' })
      if (!isActiveCloneList(result)) return NOTHING_RECONCILED
      const known = new Set(result.clones.map((item) => item.cloneId))
      const held = get().clones
      const dropped = held.filter(
        (item) =>
          askedWhileRunning.has(item.cloneId) &&
          isBackgroundCloneRunning(item.phase) &&
          !known.has(item.cloneId),
      )
      const finished = result.clones.filter(
        (item) =>
          item.phase === 'done' &&
          item.projectPath !== null &&
          held.some(
            (previous) =>
              previous.cloneId === item.cloneId && isBackgroundCloneRunning(previous.phase),
          ),
      )
      set((state) => {
        const droppedIds = new Set(dropped.map((item) => item.cloneId))
        let next: readonly BackgroundRepositoryCloneSnapshot[] = state.clones.filter(
          (item) => !droppedIds.has(item.cloneId),
        )
        for (const snapshot of result.clones) next = upsertInList(next, snapshot)
        return { clones: next }
      })
      return { dropped, finished }
    } catch {
      return NOTHING_RECONCILED
    }
  },

  upsertSnapshot(snapshot) {
    set((state) => ({ clones: upsertInList(state.clones, snapshot) }))
  },

  applyProgress(progress) {
    if (progress.snapshot === undefined) return
    get().upsertSnapshot(progress.snapshot)
  },

  async cancelClone(cloneId) {
    if (!('repositoryClone' in api)) return
    await api.repositoryClone({ action: 'cancel', operationId: cloneId })
  },

  async retryClone(cloneId) {
    if (!('repositoryClone' in api)) {
      return { ok: false, code: 'unknown', message: 'Repository cloning is unavailable.' }
    }
    const raw = await api.repositoryClone({ action: 'retry', cloneId })
    if (!isStartResult(raw)) {
      return { ok: false, code: 'unknown', message: 'Unexpected response while retrying clone.' }
    }
    if (raw.ok) {
      get().upsertSnapshot(raw.snapshot)
      return raw
    }
    if (raw.message === CLONE_NO_LONGER_TRACKED_MESSAGE) {
      // The Host replaced or forgot this clone without telling the window: its banner is stale.
      set((state) => ({ clones: state.clones.filter((item) => item.cloneId !== cloneId) }))
    }
    return raw
  },

  async dismissClone(cloneId) {
    set((state) => ({
      clones: state.clones.filter((item) => item.cloneId !== cloneId),
    }))
    if (!('repositoryClone' in api)) return
    await api.repositoryClone({ action: 'dismiss', cloneId })
  },

  resetForTests() {
    set({ clones: [], hydrated: false, dialogOpen: false })
  },
}))
