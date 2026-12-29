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

  it('rolls back every unconfirmed key across queued picks when both are refused', () => {
    const key = 'session-batch'
    const baseline = {
      workspaceKind: 'worktree' as const,
      baseRef: 'main',
      startFromOrigin: true,
      customBranch: null,
      existingWorkspaceId: null,
      existingWorktreePath: null,
    }
    const pick1 = beginPlanPick(key, { customBranch: 'feat/new' }, baseline)
    const pick2 = beginPlanPick(
      key,
      { baseRef: 'develop' },
      { ...baseline, customBranch: 'feat/new' },
    )

    expect(
      refusedPickRollback({
        key,
        pick: pick1,
        picked: { customBranch: 'feat/new' },
        previous: baseline,
      }),
    ).toBeNull()
    expect(
      refusedPickRollback({
        key,
        pick: pick2,
        picked: { baseRef: 'develop' },
        previous: { ...baseline, customBranch: 'feat/new' },
      }),
    ).toEqual({
      customBranch: null,
      baseRef: 'main',
    })
  })
})
