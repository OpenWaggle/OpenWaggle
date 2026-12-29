import { describe, expect, it } from 'vitest'
import { beginPlanPick, refusedPickRollback } from '../session-workspace-plan-write'

describe('refusedPickRollback', () => {
  it('restores customBranch, existingWorkspaceId, and existingWorktreePath on handoff refusal', () => {
    const key = 'session-1'
    const pick = beginPlanPick(key)
    const rollback = refusedPickRollback({
      key,
      pick,
      picked: {
        workspaceKind: 'worktree',
        existingWorkspaceId: 'ws-refused',
        existingWorktreePath: '/wt/refused',
        customBranch: null,
      },
      previous: {
        workspaceKind: 'worktree',
        baseRef: 'main',
        startFromOrigin: true,
        customBranch: 'feat/prior',
        existingWorkspaceId: null,
        existingWorktreePath: null,
      },
    })

    expect(rollback).toEqual({
      workspaceKind: 'worktree',
      existingWorkspaceId: null,
      existingWorktreePath: null,
      customBranch: 'feat/prior',
    })
  })
})
