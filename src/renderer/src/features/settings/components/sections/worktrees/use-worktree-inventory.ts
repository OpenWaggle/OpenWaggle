import { RepositoryPath } from '@shared/types/brand'
import type { WorktreeInventoryEntry, WorktreeMeasurement } from '@shared/types/worktree-inventory'
import {
  type QueryClient,
  queryOptions,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'

/** The Host caches a measurement for an hour; asking again sooner only returns that. */
const SPACE_STALE_MS = 3_600_000

const WORKTREE_INVENTORY_QUERY_KEY = ['worktree-inventory'] as const
const AUTOMATIC_WORKTREE_REMOVAL_LOG_QUERY_KEY = ['automatic-worktree-removal-log'] as const
const WORKTREE_SPACE_QUERY_KEY = 'worktree-space'

function worktreeInventoryQueryOptions() {
  return queryOptions({
    queryKey: WORKTREE_INVENTORY_QUERY_KEY,
    queryFn: () => api.getWorktreeInventory(),
  })
}

function automaticWorktreeRemovalLogQueryOptions() {
  return queryOptions({
    queryKey: AUTOMATIC_WORKTREE_REMOVAL_LOG_QUERY_KEY,
    queryFn: () => api.getAutomaticWorktreeRemovalLog(),
  })
}

export function useAutomaticWorktreeRemovalLog() {
  return useQuery(automaticWorktreeRemovalLogQueryOptions())
}

/*
 * Measuring walks a whole folder tree, so the page asks for one worktree at a time, in the order
 * it lists them, and each row fills in as its answer arrives.
 */
let measurementQueue: Promise<unknown> = Promise.resolve()

function measureInTurn(projectPath: string, path: string) {
  const task = () => api.measureWorktree(RepositoryPath(projectPath), path)
  const turn = measurementQueue.then(task, task)
  measurementQueue = turn.catch(() => undefined)
  return turn
}

/** The worktree a measurement is for. */
export type MeasuredWorktree = Pick<WorktreeInventoryEntry, 'path' | 'projectPath'>

/** A worktree Git no longer lists: its row is going, so its answer is no size to keep. */
function noLongerRegistered(measurement: WorktreeMeasurement | undefined) {
  return measurement !== undefined && !('reclaimableBytes' in measurement)
}

function spaceQueryKey(entry: MeasuredWorktree) {
  return [WORKTREE_SPACE_QUERY_KEY, entry.path, entry.projectPath] as const
}

/**
 * A worktree's measurement. One Git no longer lists reads the list again, which drops its row,
 * and its answer is stale at once, so a worktree made again at that path is measured anew.
 */
function spaceQueryOptions(entry: MeasuredWorktree, client: QueryClient) {
  return queryOptions({
    queryKey: spaceQueryKey(entry),
    queryFn: async () => {
      const measurement = await measureInTurn(entry.projectPath, entry.path)
      if (noLongerRegistered(measurement)) {
        void client.invalidateQueries(worktreeInventoryQueryOptions())
      }
      return measurement
    },
    staleTime: (query) => (noLongerRegistered(query.state.data) ? 0 : SPACE_STALE_MS),
    retry: false,
  })
}

/**
 * Reclaimable space by worktree path: a number, `undefined` while measuring, null on failure or
 * for a worktree removed before its measurement (its row is going).
 */
export type WorktreeSpaceByPath = ReadonlyMap<string, number | null | undefined>

function spaceOf(result: {
  readonly isError: boolean
  readonly data: WorktreeMeasurement | undefined
}) {
  if (result.isError) return null
  if (result.data === undefined) return undefined
  return 'reclaimableBytes' in result.data ? result.data.reclaimableBytes : null
}

export function useWorktreeSpace(entries: readonly WorktreeInventoryEntry[]) {
  const client = useQueryClient()
  return useQueries({
    queries: entries.map((entry) => spaceQueryOptions(entry, client)),
    combine: (results) =>
      new Map(results.map((result, index) => [entries[index]?.path ?? '', spaceOf(result)])),
  })
}

export function useWorktreeInventory() {
  return useQuery(worktreeInventoryQueryOptions())
}

/** Reads the list and the removal record again after something changed them. */
export function useRefreshWorktreeInventory() {
  const queryClient = useQueryClient()
  return async (removed: readonly MeasuredWorktree[] = []) => {
    for (const worktree of removed) queryClient.removeQueries({ queryKey: spaceQueryKey(worktree) })
    await queryClient.invalidateQueries(automaticWorktreeRemovalLogQueryOptions())
    await queryClient.invalidateQueries(worktreeInventoryQueryOptions())
    return queryClient.getQueryData(worktreeInventoryQueryOptions().queryKey)
  }
}
