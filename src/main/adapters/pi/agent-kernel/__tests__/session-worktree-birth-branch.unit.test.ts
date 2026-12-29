import { beforeEach, describe, expect, it, vi } from 'vitest'

const renameWorktreeBranchSafelyMock = vi.fn()

vi.mock('../../../git/worktree-branch-rename', () => ({
  renameWorktreeBranchSafely: (input: unknown) => renameWorktreeBranchSafelyMock(input),
}))

import {
  finalizeBornWorktreeBranch,
  startWorktreeBranchNaming,
} from '../session-worktree-birth-branch'

const WORKSPACE_ID = '0195f0aa-1111-7000-8000-abcdef123456'

describe('session-worktree-birth-branch', () => {
  beforeEach(() => {
    renameWorktreeBranchSafelyMock.mockReset()
  })

  it('skips naming when mode is off or the workspace already uses a custom branch', () => {
    expect(
      startWorktreeBranchNaming(`ow/session-${WORKSPACE_ID}`, {
        mode: 'off',
        prefix: 'ow',
        promptText: 'Fix sidebar',
      }),
    ).toBeNull()
    expect(
      startWorktreeBranchNaming('feat/user-chosen', {
        mode: 'prefix',
        prefix: 'ow',
        promptText: 'Fix sidebar',
      }),
    ).toBeNull()
  })

  it('uses the semantic branch result when available and renames safely', async () => {
    renameWorktreeBranchSafelyMock.mockResolvedValue('ow/fix-sidebar-overlap')
    const started = startWorktreeBranchNaming(`ow/session-${WORKSPACE_ID}`, {
      mode: 'prefix',
      prefix: 'ow',
      promptText: 'Fix sidebar overlap',
      resolveSemanticBranch: async () => 'ow/fix-sidebar-overlap',
    })

    const finalBranch = await finalizeBornWorktreeBranch({
      primaryPath: '/repo',
      worktreePath: '/wt/fix',
      workspaceId: WORKSPACE_ID,
      currentBranch: `ow/session-${WORKSPACE_ID}`,
      createdBranch: true,
      started,
    })

    expect(finalBranch).toBe('ow/fix-sidebar-overlap')
    expect(renameWorktreeBranchSafelyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        desiredBranch: 'ow/fix-sidebar-overlap',
        fallbackSuffix: 'ef123456',
      }),
    )
  })

  it('falls back to a deterministic prompt slug when semantic generation rejects', async () => {
    renameWorktreeBranchSafelyMock.mockResolvedValue('feat/retry-queue-timeout')
    const started = startWorktreeBranchNaming(`ow/session-${WORKSPACE_ID}`, {
      mode: 'prefix',
      prefix: 'feat',
      promptText: 'Fix retry queue timeout',
      resolveSemanticBranch: async () => {
        throw new Error('offline')
      },
    })

    const finalBranch = await finalizeBornWorktreeBranch({
      primaryPath: '/repo',
      worktreePath: '/wt/retry',
      workspaceId: WORKSPACE_ID,
      currentBranch: `ow/session-${WORKSPACE_ID}`,
      createdBranch: true,
      started,
    })

    expect(finalBranch).toBe('feat/retry-queue-timeout')
    expect(renameWorktreeBranchSafelyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        desiredBranch: 'feat/fix-retry-queue-timeout',
      }),
    )
  })

  it('does not rename when reusing an existing branch', async () => {
    const started = startWorktreeBranchNaming(`ow/session-${WORKSPACE_ID}`, {
      mode: 'prefix',
      prefix: 'ow',
      promptText: 'Fix sidebar',
    })

    const finalBranch = await finalizeBornWorktreeBranch({
      primaryPath: '/repo',
      worktreePath: '/wt/reuse',
      workspaceId: WORKSPACE_ID,
      currentBranch: `ow/session-${WORKSPACE_ID}`,
      createdBranch: false,
      started,
    })

    expect(finalBranch).toBe(`ow/session-${WORKSPACE_ID}`)
    expect(renameWorktreeBranchSafelyMock).not.toHaveBeenCalled()
  })
})
