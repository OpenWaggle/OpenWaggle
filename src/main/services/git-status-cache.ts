import type { GitStatusRead } from '@shared/types/git-status-read'
import { isSameWorkingTree } from '@shared/utils/worktree'

const statusCache = new Map<string, { result: GitStatusRead; timestamp: number }>()
const pendingStatusReads = new Map<
  string,
  {
    readonly pending: Promise<GitStatusRead>
    readonly token: GitStatusCacheToken
    readonly startedAt: number
  }
>()
const projectGenerations = new Map<string, number>()
const invalidationListeners = new Set<(workingPath?: string) => void>()
const MAX_PENDING_READ_AGE_MS = 30_000
let globalGeneration = 0

/** Related Git read caches can follow status invalidation without importing IPC into services. */
export function subscribeGitStatusInvalidation(listener: (workingPath?: string) => void) {
  invalidationListeners.add(listener)
  return () => invalidationListeners.delete(listener)
}

export interface GitStatusCacheToken {
  readonly globalGeneration: number
  readonly projectGeneration: number
}

export function getGitStatusCacheToken(projectPath: string) {
  return {
    globalGeneration,
    projectGeneration: projectGenerations.get(projectPath) ?? 0,
  } satisfies GitStatusCacheToken
}

export function getCachedGitStatus(projectPath: string, ttlMs: number) {
  const cached = statusCache.get(projectPath)
  if (!cached || Date.now() - cached.timestamp >= ttlMs) return null
  return cached.result
}

function sameCacheToken(left: GitStatusCacheToken, right: GitStatusCacheToken) {
  return (
    left.globalGeneration === right.globalGeneration &&
    left.projectGeneration === right.projectGeneration
  )
}

export function getOrLoadCachedGitStatus(
  projectPath: string,
  ttlMs: number,
  load: () => Promise<GitStatusRead>,
) {
  const cached = getCachedGitStatus(projectPath, ttlMs)
  if (cached !== null) return Promise.resolve(cached)
  const token = getGitStatusCacheToken(projectPath)
  const existing = pendingStatusReads.get(projectPath)
  if (
    existing &&
    sameCacheToken(existing.token, token) &&
    Date.now() - existing.startedAt >= 0 &&
    Date.now() - existing.startedAt < MAX_PENDING_READ_AGE_MS
  ) {
    return existing.pending
  }

  const pending = Promise.resolve()
    .then(load)
    .then((result) => {
      // An unavailable answer is shared but not kept: a retry runs Git again, as after a refusal.
      if (pendingStatusReads.get(projectPath)?.pending === pending && !('unavailable' in result)) {
        setCachedGitStatus(projectPath, result, token)
      }
      return result
    })
    .finally(() => {
      if (pendingStatusReads.get(projectPath)?.pending === pending) {
        pendingStatusReads.delete(projectPath)
      }
    })
  pendingStatusReads.set(projectPath, { pending, token, startedAt: Date.now() })
  return pending
}

export function setCachedGitStatus(
  projectPath: string,
  result: GitStatusRead,
  token: GitStatusCacheToken,
) {
  const currentToken = getGitStatusCacheToken(projectPath)
  if (!sameCacheToken(token, currentToken)) return
  statusCache.set(projectPath, { result, timestamp: Date.now() })
}

/**
 * Drops the cached status of `workingPath`'s tree, or of every tree. The Session Host holds this
 * cache (ADR 0079) and has no windows: the desktop app tells its windows after a mutation it
 * relayed (`ipc/git/working-tree-change-broadcast.ts`).
 */
export function invalidateGitStatusCache(workingPath?: string) {
  for (const listener of invalidationListeners) listener(workingPath)
  if (workingPath === undefined) {
    globalGeneration += 1
    projectGenerations.clear()
    statusCache.clear()
    pendingStatusReads.clear()
    return
  }

  const affected = new Set<string>([workingPath])
  for (const cachedPath of [
    ...statusCache.keys(),
    ...pendingStatusReads.keys(),
    ...projectGenerations.keys(),
  ]) {
    if (isSameWorkingTree(cachedPath, workingPath)) affected.add(cachedPath)
  }

  for (const path of affected) {
    projectGenerations.set(path, (projectGenerations.get(path) ?? 0) + 1)
    statusCache.delete(path)
    pendingStatusReads.delete(path)
  }
}
