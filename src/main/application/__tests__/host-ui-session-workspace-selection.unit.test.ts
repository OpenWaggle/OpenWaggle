import { describe, expect, it } from 'vitest'
import { resolveCreateWorkspaceSelection } from '../host-ui-session-workspace-selection'

describe('resolveCreateWorkspaceSelection', () => {
  it('honors workspaceKind local even when a stale existingWorkspaceId is present', () => {
    expect(
      resolveCreateWorkspaceSelection(
        {
          workspaceKind: 'local',
          existingWorkspaceId: 'ws-stale',
          customBranch: 'feat/ignored',
        },
        'worktree',
        true,
      ),
    ).toEqual({ mode: 'local' })
  })

  it('routes existingWorkspaceId to existing mode when workspaceKind is worktree', () => {
    expect(
      resolveCreateWorkspaceSelection(
        { workspaceKind: 'worktree', existingWorkspaceId: '  ws-ready-1  ' },
        'local',
        true,
      ),
    ).toEqual({ mode: 'existing', workspaceId: 'ws-ready-1' })
  })

  it('builds a new-worktree selection with optional branch and folderHint', () => {
    expect(
      resolveCreateWorkspaceSelection(
        {
          workspaceKind: 'worktree',
          baseRef: 'develop',
          startFromOrigin: false,
          customBranch: 'feat/custom',
          folderHint: 'Fix dark mode badges',
        },
        'local',
        true,
      ),
    ).toEqual({
      mode: 'new-worktree',
      baseRef: 'develop',
      startFromOrigin: false,
      branch: 'feat/custom',
      folderHint: 'Fix dark mode badges',
    })
  })
})
