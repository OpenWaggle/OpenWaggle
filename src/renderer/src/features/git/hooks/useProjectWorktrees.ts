import { RepositoryPath } from '@shared/types/brand'
import type { GitWorktreeInfo } from '@shared/types/git'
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
    readonly worktrees: readonly ReusableProjectWorktree[]
  }>({ projectPath: null, worktrees: [] })

  useEffect(() => {
    if (!projectPath || !enabled) return
    let cancelled = false
    const load = () => {
      void api
        .listGitWorktrees(RepositoryPath(projectPath))
        .then((result) => {
          if (cancelled) return
          setState({ projectPath, worktrees: toReusableWorktrees(result.worktrees) })
        })
        .catch((error: unknown) => {
          logger.debug('Could not list project worktrees for composer', { error: String(error) })
        })
    }
    load()
    const unsubscribe = api.onGitWorkingTreeChanged(() => load())
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [projectPath, enabled])

  return projectPath && enabled && state.projectPath === projectPath ? state.worktrees : []
}
