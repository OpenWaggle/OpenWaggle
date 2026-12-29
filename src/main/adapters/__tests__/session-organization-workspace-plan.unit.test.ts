import { describe, expect, it } from 'vitest'
import { newWorkspacePlan } from '../session-organization-workspace-plan'

describe('newWorkspacePlan', () => {
  it('inherits defaultStartFromOrigin for fresh new-worktree handoffs when startFromOrigin is omitted', () => {
    const plan = newWorkspacePlan({
      sessionId: 'sess-1',
      projectPath: '/repo',
      workspace: { mode: 'new-worktree', baseRef: 'main' },
      now: 1,
      defaultStartFromOrigin: true,
    })

    expect(plan.startFromOrigin).toBe(1)
    expect(plan.worktreeBaseRef).toBe('main')
  })

  it('honors an explicit startFromOrigin: false over defaultStartFromOrigin', () => {
    const plan = newWorkspacePlan({
      sessionId: 'sess-1',
      projectPath: '/repo',
      workspace: { mode: 'new-worktree', baseRef: 'main', startFromOrigin: false },
      now: 1,
      defaultStartFromOrigin: true,
    })

    expect(plan.startFromOrigin).toBe(0)
  })

  it('keeps seeded handoffs pinned to sourceHead even when defaultStartFromOrigin is true', () => {
    const plan = newWorkspacePlan({
      sessionId: 'sess-1',
      projectPath: '/repo',
      workspace: { mode: 'new-worktree', baseRef: 'main' },
      now: 1,
      defaultStartFromOrigin: true,
      preparedHandoff: {
        transfer: 'deferred-new-worktree',
        workspaceId: 'ws-1',
        projectPath: '/repo',
        workingPath: '/wt/ws-1',
        worktreeBranch: 'ow/session-ws-1',
        snapshotRef: 'refs/openwaggle/handoff/1',
        sourceHead: '0123456789abcdef0123456789abcdef01234567',
      },
    })

    expect(plan.startFromOrigin).toBe(0)
    expect(plan.worktreeBaseRef).toBe('0123456789abcdef0123456789abcdef01234567')
  })
})
