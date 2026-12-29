import type { WorkingPath } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { resolveSessionWorkingDir } from '@shared/utils/worktree'
import { useEffect, useEffectEvent } from 'react'
import { selectWorkingTreeStatus, useGitStore } from '@/features/git'
import { api } from '@/shared/lib/ipc'
import { buildSessionGitIndicator, buildSessionWorktreeDiff } from '../lib/session-git-indicator'

/**
 * Load git status for every listed session's working tree, so each row can show its
 * own state rather than the active session's.
 *
 * Fetching per session is affordable because the main process caches status behind a
 * short TTL and de-duplicates by path, so sessions sharing a working tree — every
 * local-mode session in one project — collapse to a single git invocation.
 */
export function useSessionGitIndicators(sessions: readonly SessionSummary[]) {
  const refreshStatus = useGitStore((s) => s.refreshStatus)

  const brandByPath = new Map<string, WorkingPath>()
  for (const session of sessions) {
    const workingPath = sessionWorkingPath(session)
    if (workingPath !== null) brandByPath.set(String(workingPath), workingPath)
  }
  // List identity changes when Git loading state rerenders Sidebar. Refresh only
  // when the working-path set changes, or the refresh itself schedules another read.
  const workingPathsKey = JSON.stringify([...brandByPath.keys()].sort())
  const refreshWorkingPaths = useEffectEvent(() => {
    for (const branded of brandByPath.values()) void refreshStatus(branded)
  })
  const refreshChangedPath = useEffectEvent((workingPath: string) => {
    const branded = brandByPath.get(workingPath)
    if (branded !== undefined) void refreshStatus(branded)
  })

  useEffect(() => {
    if (workingPathsKey !== '[]') refreshWorkingPaths()
  }, [workingPathsKey])

  /*
   * Keep BACKGROUND sessions current too. The active session is refreshed on its own
   * turn boundary, but a session the user is not looking at would otherwise keep its
   * indicator from first load until the list happened to rebuild — which defeats the
   * point of showing per-session state. Any tracked path that the main process reports
   * as changed is re-read here.
   */
  useEffect(() => {
    return api.onGitWorkingTreeChanged(({ workingPath }) => {
      refreshChangedPath(workingPath)
    })
  }, [])
}

/** The working tree a session row describes, or null when it has no project. */
export function sessionWorkingPath(session: SessionSummary) {
  return resolveSessionWorkingDir(
    {
      ...(session.workspaceKind === undefined ? {} : { workspaceKind: session.workspaceKind }),
      worktreePath: session.worktreePath ?? null,
    },
    session.projectPath,
  )
}

/** Named branch a pending worktree Session will be born on (e.g. from "Work on this"), or null. */
function pendingNamedWorktreeBranch(session: SessionSummary) {
  if (session.workspaceKind !== 'worktree' || session.worktreePath) return null
  const trimmed = session.worktreeBranch?.trim()
  return trimmed !== undefined && trimmed.length > 0 ? trimmed : null
}

/** One session's working-tree indicator, empty until its status is known. */
export function useSessionGitIndicator(session: SessionSummary) {
  const workingPath = sessionWorkingPath(session)
  const status = useGitStore((s) => selectWorkingTreeStatus(s, workingPath).status)
  if (pendingNamedWorktreeBranch(session) !== null) return buildSessionGitIndicator(null)
  return buildSessionGitIndicator(status)
}

/**
 * The git branch this session's working tree is on, or null until status is known.
 *
 * Read separately from the ahead/behind indicator because a row shows the branch as an
 * icon whose accessible name carries the value, while divergence renders as text.
 */
export function useSessionGitBranch(session: SessionSummary) {
  const workingPath = sessionWorkingPath(session)
  const branch = useGitStore((s) => selectWorkingTreeStatus(s, workingPath).status?.branch)
  const pendingBranch = pendingNamedWorktreeBranch(session)
  if (pendingBranch !== null) return pendingBranch
  const trimmed = branch?.trim()
  if (trimmed !== undefined && trimmed.length > 0) return trimmed
  const namedBranch = session.workspaceKind === 'worktree' ? session.worktreeBranch?.trim() : ''
  return namedBranch !== undefined && namedBranch.length > 0 ? namedBranch : null
}

/**
 * Worktree-only line diff stats (`+additions -deletions`). Always null for local checkouts and
 * clean worktrees.
 */
export function useSessionWorktreeDiff(session: SessionSummary) {
  const workingPath = sessionWorkingPath(session)
  const status = useGitStore((s) => selectWorkingTreeStatus(s, workingPath).status)
  return buildSessionWorktreeDiff(status, session.workspaceKind)
}
