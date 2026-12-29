import { describe, expect, it } from 'vitest'
import { buildSessionWorktreePlan } from '../useSendMessage.worktree-plan'

describe('buildSessionWorktreePlan', () => {
  it('omits existingWorkspaceId, customBranch, and folderHint when workspaceKind is local', () => {
    expect(
      buildSessionWorktreePlan(
        {
          projectPath: '/repo',
          plan: {
            workspaceKind: 'local',
            baseRef: 'main',
            startFromOrigin: false,
            customBranch: 'feat/ignored',
            existingWorkspaceId: 'ws-stale',
          },
        },
        'Fix sidebar layout',
      ),
    ).toEqual({
      workspaceKind: 'local',
      baseRef: 'main',
      startFromOrigin: false,
    })
  })

  it('passes folderHint and customBranch for new worktrees and omits them when reusing an existing worktree', () => {
    expect(
      buildSessionWorktreePlan(
        {
          projectPath: '/repo',
          plan: {
            workspaceKind: 'worktree',
            baseRef: 'main',
            startFromOrigin: true,
            customBranch: 'feat/badges',
          },
        },
        'Add neutral badges to branch picker',
      ),
    ).toEqual({
      workspaceKind: 'worktree',
      baseRef: 'main',
      startFromOrigin: true,
      customBranch: 'feat/badges',
      folderHint: 'Add neutral badges to branch picker',
    })

    expect(
      buildSessionWorktreePlan(
        {
          projectPath: '/repo',
          plan: {
            workspaceKind: 'worktree',
            baseRef: 'main',
            startFromOrigin: true,
            customBranch: 'feat/ignored',
            existingWorkspaceId: 'ws-existing',
          },
        },
        'Continue work',
      ),
    ).toEqual({
      workspaceKind: 'worktree',
      baseRef: 'main',
      startFromOrigin: true,
      existingWorkspaceId: 'ws-existing',
    })
  })
})
