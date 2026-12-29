import { RepositoryPath } from '@shared/types/brand'
import type { WorkspaceKind, VcsChangeRequest } from '@shared/types/git'
import type { ChangeRequestAdoption } from '@shared/types/ipc-invoke-git'
import { sessionWorktreeBranch } from '@shared/utils/worktree'
import { useEffect, useState } from 'react'
import {
  beginPlanPick,
  confirmPlanPick,
  refusedPickRollback,
  type SessionWorkspacePlan,
  SessionWorkspacePlanRefusal,
  writeSessionWorkspacePlan,
} from '@/features/git/lib/session-workspace-plan-write'
import { resolveWorktreeSendPlan } from '@/features/git/lib/worktree-send-plan'
import {
  PROJECTLESS_DRAFT_WORKTREE_PLAN_KEY,
  useWorktreePlanStore,
  type WorktreePlanOverride,
} from '@/features/git/state/worktree-plan-store'
import {
  enqueueWorktreePlanWrite,
  worktreePlanKey,
} from '@/features/git/state/worktree-plan-writes'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import { useUIStore } from '@/shell/ui-store'
import { type ProjectBranchStatus, useProjectBranchState } from './useProjectBranchState'
import { type ReusableProjectWorktree, useProjectWorktrees } from './useProjectWorktrees'

const logger = createRendererLogger('composer-context-strip')

import {
  existingWorktreeClearPatch,
  resolveActiveExistingWorktree,
  resolveEffectivePlan,
  type SessionContextRowCoreState,
  type UseSessionContextRowInput,
} from './session-context-row-model'

export interface SessionContextRowState extends SessionContextRowCoreState {
  readonly branchStatus: ProjectBranchStatus
}

function mergePlanOverrides(
  projectless: WorktreePlanOverride | undefined,
  scoped: WorktreePlanOverride | undefined,
) {
  return projectless ? { ...scoped, ...projectless } : scoped
}

/**
 * Controller for the composer context strip (WS1b). Effective plan values are
 * computed from per-session overrides layered over the session defaults (no
 * props-into-state sync), and persisted to the backend so worktree birth uses
 * them.
 */
export function useSessionContextRow(input: UseSessionContextRowInput) {
  const {
    sessionId,
    projectPath,
    isFirstMessage,
    session,
    defaultWorkspaceKind,
    defaultStartFromOrigin = false,
  } = input
  const hasWorktree = Boolean(session?.worktreePath?.trim())
  // Sessions are created lazily on first send, so before that key the plan on a
  // draft key derived from the project; the send path flushes it onto the new
  // session (review renderer-B1). Falls back to the session id once it exists.
  const sessionKey = worktreePlanKey({ sessionId, projectPath, isFirstMessage })

  const scopedOverride = useWorktreePlanStore((state) =>
    sessionKey ? state.bySessionId[sessionKey] : undefined,
  )
  const projectlessOverride = useWorktreePlanStore((state) =>
    !sessionId && projectPath ? state.bySessionId[PROJECTLESS_DRAFT_WORKTREE_PLAN_KEY] : undefined,
  )
  const override = mergePlanOverrides(projectlessOverride, scopedOverride)
  const setOverride = useWorktreePlanStore((s) => s.setOverride)
  const writeOverride = (patch: WorktreePlanOverride) => {
    if (!sessionKey) return
    setOverride(sessionKey, patch)
    if (!sessionId && projectPath && projectlessOverride) {
      setOverride(PROJECTLESS_DRAFT_WORKTREE_PLAN_KEY, patch)
    }
  }

  const branches = useProjectBranchState(projectPath)
  const projectWorktrees = useProjectWorktrees(projectPath, isFirstMessage)
  const reusableWorktrees = projectWorktrees.worktrees
  const [changeRequests, setChangeRequests] = useState<readonly VcsChangeRequest[]>([])
  const [worktreeCheck, setWorktreeCheck] = useState<{
    readonly path: string
    readonly exists: boolean
  } | null>(null)

  /*
   * A recorded worktree can vanish out-of-band, and the send must stop rather than the
   * agent silently receiving a fresh empty tree. Re-checked when the recorded path
   * changes and whenever this session's working tree is reported as changed.
   */
  const recordedWorktreePath = session?.worktreePath?.trim() ?? null
  // undefined = not yet checked for this path, so a send is never blocked on an unknown.
  const worktreeExists =
    worktreeCheck?.path === recordedWorktreePath ? worktreeCheck.exists : undefined
  useEffect(() => {
    if (recordedWorktreePath === null) return
    let cancelled = false
    const check = () => {
      void api
        .checkSessionWorktree(recordedWorktreePath)
        .then((result) => {
          if (!cancelled) setWorktreeCheck({ path: recordedWorktreePath, exists: result.exists })
        })
        .catch((error: unknown) =>
          logger.warn('Failed to check Session worktree', { error: String(error) }),
        )
    }
    check()
    const unsubscribe = api.onGitWorkingTreeChanged(({ workingPath }) => {
      if (workingPath === recordedWorktreePath) check()
    })
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [recordedWorktreePath])

  const effectivePlan = resolveEffectivePlan(
    override,
    session,
    defaultWorkspaceKind,
    branches.currentBranch,
    branches.defaultBranch,
    defaultStartFromOrigin,
  )
  const { workspaceKind, baseRef, startFromOrigin, customBranch } = effectivePlan
  const { existingWorkspaceId, existingWorktreePath } = resolveActiveExistingWorktree(
    effectivePlan,
    projectWorktrees,
  )

  const previous: SessionWorkspacePlan = {
    ...effectivePlan,
    existingWorkspaceId,
    existingWorktreePath,
  }
  const pick = (picked: WorktreePlanOverride) => {
    if (!sessionKey) return
    writeOverride(picked)
    if (!sessionId) return
    const pickId = beginPlanPick(sessionKey, picked, previous)
    const latestOverride = useWorktreePlanStore.getState().bySessionId[sessionKey]
    const resolvedNext = resolveEffectivePlan(
      { ...latestOverride, ...picked },
      session,
      defaultWorkspaceKind,
      branches.currentBranch,
      branches.defaultBranch,
      defaultStartFromOrigin,
    )
    const active = resolveActiveExistingWorktree(resolvedNext, projectWorktrees)
    void enqueueWorktreePlanWrite(sessionKey, () =>
      writeSessionWorkspacePlan(sessionId, { ...resolvedNext, ...active }).then(
        () => confirmPlanPick(sessionKey, pickId),
        (error: unknown) => {
          logger.warn('Failed to hand off Session Workspace', { error: String(error) })
          if (!(error instanceof SessionWorkspacePlanRefusal)) return
          const rollback = refusedPickRollback({ key: sessionKey, pick: pickId, picked, previous })
          if (rollback) setOverride(sessionKey, rollback)
          useUIStore
            .getState()
            .showToast(`Could not change where this Session runs: ${error.message}`, 'error')
        },
      ),
    )
  }

  const pickClearingExisting = (picked: WorktreePlanOverride) => {
    const latest = sessionKey ? useWorktreePlanStore.getState().bySessionId[sessionKey] : undefined
    pick({ ...picked, ...existingWorktreeClearPatch(latest) })
  }
  const setWorkspaceKind = (mode: WorkspaceKind) => pickClearingExisting({ workspaceKind: mode })
  const setBaseRef = (next: string) => pickClearingExisting({ baseRef: next.trim() || null })
  const setStartFromOrigin = (next: boolean) => pickClearingExisting({ startFromOrigin: next })
  const setCustomBranch = (next: string | null) =>
    pickClearingExisting({ customBranch: next?.trim() || null })
  const selectExistingWorktree = (wt: ReusableProjectWorktree) =>
    pick({
      workspaceKind: 'worktree',
      existingWorkspaceId: wt.workspaceId,
      existingWorktreePath: wt.path,
      customBranch: null,
    })

  const loadChangeRequests = async () => {
    if (!projectPath) return
    try {
      const result = await api.listChangeRequests(RepositoryPath(projectPath))
      if (result.ok) setChangeRequests(result.changeRequests)
      else logger.warn('Failed to list change requests', { code: result.code })
    } catch (error) {
      logger.warn('Failed to list change requests', { error: String(error) })
    }
  }

  const checkoutChangeRequest = async (headRef: string) => {
    if (!projectPath) return false
    /*
     * Worktree mode fetches by change-request URL, not by head branch name: the branch only exists
     * on `origin` for a same-repository change request, so a fork-based one either failed or
     * silently resolved to an unrelated origin branch of the same name.
     */
    const selected = changeRequests.find((request) => request.headRef === headRef)
    /*
     * A worktree-mode session only needs the ref as a base for its own tree, so fetch it and
     * record it. Checking it out would switch the user's opened checkout to the change-request
     * branch - a tree this session never runs in - and would fail or leave partial state when
     * that checkout is dirty.
     */
    const adoption: ChangeRequestAdoption = workspaceKind === 'worktree' ? 'fetch' : 'checkout'
    const reference = adoption === 'fetch' ? (selected?.url ?? headRef) : headRef
    try {
      const result = await api.checkoutChangeRequest(
        RepositoryPath(projectPath),
        reference,
        adoption,
      )
      if (result.ok) {
        // Main reports the ref it actually made available, which for a fetch is a local ref.
        setBaseRef(result.reference)
        return true
      }
      logger.warn('Change request adoption failed', { code: result.code, adoption })
      return false
    } catch (error) {
      logger.warn('Change request adoption failed', { error: String(error), adoption })
      return false
    }
  }

  const sendPlan = resolveWorktreeSendPlan({
    isFirstMessage,
    workspaceKind,
    hasWorktree,
    baseRef,
    existingWorkspaceId,
    ...(worktreeExists === undefined ? {} : { worktreeExists }),
  })

  const recreateWorktree = async () => {
    if (!projectPath || recordedWorktreePath === null) return false
    const forkPoint = baseRef?.trim()
    if (sessionId === null || !forkPoint) return false
    try {
      /*
       * Main resolves the branch from the session id. Deriving it here missed the legacy convention
       * entirely, so recreating an older session's tree created a fresh branch at the base ref and
       * left the agent's commits stranded on the old one.
       */
      const result = await api.createGitWorktree(RepositoryPath(projectPath), {
        path: recordedWorktreePath,
        branch: sessionWorktreeBranch(String(sessionId)),
        baseRef: forkPoint,
        sessionId: String(sessionId),
      })
      if (result.ok) setWorktreeCheck({ path: recordedWorktreePath, exists: true })
      return result.ok
    } catch (error) {
      logger.warn('Failed to recreate Session worktree', { error: String(error) })
      return false
    }
  }

  // Running in the opened checkout is a real change of isolation, so it is recorded on the
  // session rather than only reflected in this row.
  const switchToLocalMode = () =>
    pick({
      workspaceKind: 'local',
      baseRef,
      startFromOrigin,
      existingWorkspaceId: null,
      existingWorktreePath: null,
    })

  return {
    /*
     * Normally the row only appears before a worktree exists, because after that there
     * is nothing left to choose. A vanished worktree is the exception: the row has to
     * come back to carry the message and the recover/switch actions.
     */
    visible: sessionKey !== '',
    editable: isFirstMessage && sendPlan.kind !== 'worktree-missing',
    workspaceKind,
    baseRef,
    worktreePath: recordedWorktreePath,
    startFromOrigin,
    customBranch,
    existingWorkspaceId,
    existingWorktreePath,
    reusableWorktrees,
    branchNames: branches.names,
    branchStatus: branches.status,
    changeRequests,
    sendPlan,
    setWorkspaceKind,
    setBaseRef,
    setStartFromOrigin,
    setCustomBranch,
    selectExistingWorktree,
    loadChangeRequests,
    checkoutChangeRequest,
    recreateWorktree,
    switchToLocalMode,
  } satisfies SessionContextRowState
}
