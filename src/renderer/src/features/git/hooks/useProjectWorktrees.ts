import { RepositoryPath } from '@shared/types/brand'
import type { GitWorktreeInfo } from '@shared/types/git'
import { isSameWorkingTree } from '@shared/utils/worktree'
import { useEffect, useState } from 'react'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'

const logger = createRendererLogger('project-worktrees')

export interface ReusableProjectWorktree {
  readonly workspaceId: string
  readonly path: string
  readonly branch: string | null
  readonly lastUsedAt: number
}

function toReusableWorktrees(worktrees: readonly GitWorktreeInfo[]) {
  const reusable: ReusableProjectWorktree[] = []
  for (const worktree of worktrees) {
    if (worktree.isMain || !worktree.workspaceId) continue
    reusable.push({
      workspaceId: worktree.workspaceId,
      path: worktree.path,
      branch: worktree.branch,
      lastUsedAt: worktree.lastUsedAt ?? 0,
    })
  }
  return reusable.sort(
    (left, right) => right.lastUsedAt - left.lastUsedAt || left.path.localeCompare(right.path),
  )
}

/**
 * Loads ready managed worktrees for the active project so the composer Workspace menu can offer
 * "Previous worktree" and existing worktree reuse before the first message.
 */
export function useProjectWorktrees(projectPath: string | null, enabled: boolean) {
  const [state, setState] = useState<{
    readonly projectPath: string | null
    readonly loaded: boolean
    readonly worktrees: readonly ReusableProjectWorktree[]
  }>({ projectPath: null, loaded: false, worktrees: [] })

  useEffect(() => {
    if (!projectPath || !enabled) return
    let cancelled = false
    let requestSeq = 0
    const knownPaths = new Set<string>([projectPath])
    const load = () => {
      requestSeq += 1
      const currentSeq = requestSeq
      void api
        .listGitWorktrees(RepositoryPath(projectPath))
        .then((result) => {
          if (cancelled || currentSeq !== requestSeq) return
          const worktrees = toReusableWorktrees(result.worktrees)
          knownPaths.clear()
          knownPaths.add(projectPath)
          for (const wt of result.worktrees) knownPaths.add(wt.path)
          setState({ projectPath, loaded: true, worktrees })
        })
        .catch((error: unknown) => {
          logger.debug('Could not list project worktrees for composer', { error: String(error) })
        })
    }
    load()
    const unsubscribe = api.onGitWorkingTreeChanged(({ workingPath }) => {
      if (!workingPath || [...knownPaths].some((known) => isSameWorkingTree(known, workingPath))) {
        load()
      }
    })
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [projectPath, enabled])

  const isCurrent = projectPath !== null && enabled && state.projectPath === projectPath
  return {
    worktrees: isCurrent ? state.worktrees : [],
    loaded: isCurrent && state.loaded,
  }
}

/** Tracks whether a session's recorded worktree folder still exists on disk. */
export function useRecordedWorktreeExists(recordedWorktreePath: string | null) {
  const [check, setCheck] = useState<{ path: string; exists: boolean } | null>(null)
  useEffect(() => {
    if (recordedWorktreePath === null) return
    let cancelled = false
    const run = () => {
      void api
        .checkSessionWorktree(recordedWorktreePath)
        .then((result) => {
          if (!cancelled) setCheck({ path: recordedWorktreePath, exists: result.exists })
        })
        .catch((error: unknown) =>
          logger.warn('Failed to check Session worktree', { error: String(error) }),
        )
    }
    run()
    const unsubscribe = api.onGitWorkingTreeChanged(({ workingPath }) => {
      if (workingPath === recordedWorktreePath) run()
    })
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [recordedWorktreePath])

  return {
    exists: check?.path === recordedWorktreePath ? check.exists : undefined,
    markExists: (path: string) => setCheck({ path, exists: true }),
  }
}
