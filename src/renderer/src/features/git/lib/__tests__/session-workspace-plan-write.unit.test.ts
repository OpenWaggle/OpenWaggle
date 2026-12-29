import { describe, expect, it } from 'vitest'
import {
  beginPlanPick,
  confirmPlanPick,
  refusedPickRollback,
  settlePlanPick,
} from '../session-workspace-plan-write'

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

  it('preserves an already-confirmed earlier pick when a queued later pick is refused', () => {
    const key = 'session-partial-confirm'
    const baseline = {
      workspaceKind: 'worktree' as const,
      baseRef: 'main',
      startFromOrigin: true,
      customBranch: null,
      existingWorkspaceId: null,
      existingWorktreePath: null,
    }
    const afterPick1 = { ...baseline, customBranch: 'feat/confirmed' }
    const afterPick2 = { ...afterPick1, baseRef: 'develop' }
    const pick1 = beginPlanPick(key, { customBranch: 'feat/confirmed' }, baseline, afterPick1)
    const pick2 = beginPlanPick(key, { baseRef: 'develop' }, baseline, afterPick2)

    confirmPlanPick(key, pick1)
    expect(
      refusedPickRollback({ key, pick: pick2, picked: { baseRef: 'develop' }, previous: baseline }),
    ).toEqual({ baseRef: 'main' })
  })

  it('clears transport-failed picks with settlePlanPick so they do not leak into later rollbacks', () => {
    const key = 'session-transport-err'
    const baseline = {
      workspaceKind: 'worktree' as const,
      baseRef: 'main',
      startFromOrigin: true,
    }
    const failed = beginPlanPick(key, { customBranch: 'feat/lost' }, baseline)
    settlePlanPick(key, failed)
    const later = beginPlanPick(key, { baseRef: 'develop' }, baseline)
    expect(
      refusedPickRollback({ key, pick: later, picked: { baseRef: 'develop' }, previous: baseline }),
    ).toEqual({ baseRef: 'main' })
  })

  it('does not leak an earlier refused pick after a later queued pick fails with a transport error', () => {
    const key = 'session-refused-then-transport'
    const baseline = { workspaceKind: 'worktree' as const, baseRef: 'main', startFromOrigin: true }
    const p1 = beginPlanPick(key, { customBranch: 'feat/a' }, baseline)
    const p2 = beginPlanPick(key, { baseRef: 'develop' }, baseline)
    expect(
      refusedPickRollback({
        key,
        pick: p1,
        picked: { customBranch: 'feat/a' },
        previous: baseline,
      }),
    ).toBeNull()
    settlePlanPick(key, p2)

    const p3 = beginPlanPick(key, { startFromOrigin: false }, baseline)
    expect(
      refusedPickRollback({
        key,
        pick: p3,
        picked: { startFromOrigin: false },
        previous: baseline,
      }),
    ).toEqual({ startFromOrigin: true })
  })
})
