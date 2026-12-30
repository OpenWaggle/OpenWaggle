import { WorkingPath } from '@shared/types/brand'
import type { GitFileDiff, GitStatusSummary } from '@shared/types/git'
import { describe, expect, it, vi } from 'vitest'
import { buildDiffPanelLocalActions } from '../useDiffPanelLocalActions'

const SAMPLE_FILE: GitFileDiff = {
  path: 'src/app.ts',
  additions: 1,
  deletions: 1,
  diff: 'diff --git a/src/app.ts b/src/app.ts\n--- a/src/app.ts\n+++ b/src/app.ts\n@@ -1 +1 @@\n-a\n+b\n',
}

const STATUS: GitStatusSummary = {
  branch: 'feat/test',
  additions: 1,
  deletions: 1,
  filesChanged: 1,
  changedFiles: [
    {
      path: 'src/app.ts',
      status: 'modified',
      staged: true,
      unstaged: true,
      additions: 1,
      deletions: 1,
    },
  ],
  clean: false,
  ahead: 0,
  behind: 0,
}

function makeHandlers() {
  return {
    handleStageFile: vi.fn(),
    handleUnstageFile: vi.fn(),
    handleRevertFile: vi.fn(),
    handleStageHunk: vi.fn(),
    handleUnstageHunk: vi.fn(),
    handleRevertHunk: vi.fn(),
  }
}

describe('buildDiffPanelLocalActions', () => {
  it('disables per-hunk actions when canMutateHunks is false (combined branch + worktree diff)', () => {
    const result = buildDiffPanelLocalActions({
      canMutateLocal: true,
      canMutateHunks: false,
      activeWorkingPath: WorkingPath('/repo'),
      activeHiveGroup: null,
      activeWorktreeRunning: false,
      gitStatus: STATUS,
      shownFiles: [SAMPLE_FILE],
      handlers: makeHandlers(),
    })

    expect(result.localFileActions?.actionStateOf('src/app.ts')).toEqual({
      canStage: true,
      canUnstage: true,
      canRevert: true,
    })
    expect(result.localFileActions?.actionStateOf('src/committed-only.ts')).toBeNull()
    expect(result.hunkActions).toBeNull()
  })

  it('enables per-hunk actions and disables controls with Worker is running when active', () => {
    const handlers = makeHandlers()
    const result = buildDiffPanelLocalActions({
      canMutateLocal: true,
      canMutateHunks: true,
      activeWorkingPath: WorkingPath('/wt/worker-1'),
      activeHiveGroup: null,
      activeWorktreeRunning: true,
      gitStatus: STATUS,
      shownFiles: [SAMPLE_FILE],
      handlers,
    })

    expect(result.localFileActions?.actionStateOf('src/app.ts')).toEqual({
      canStage: true,
      canUnstage: true,
      canRevert: true,
      disabledReason: 'Worker is running',
    })
    expect(result.hunkActions?.disabledReason).toBe('Worker is running')
    result.hunkActions?.onStageHunk('src/app.ts', 0)
    expect(handlers.handleStageHunk).toHaveBeenCalledWith(
      'src/app.ts',
      expect.stringContaining('@@ -1 +1 @@'),
      WorkingPath('/wt/worker-1'),
    )
  })
})
