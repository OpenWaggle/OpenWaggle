import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  SESSION_FOLDER_MISSING_MESSAGE,
  SESSION_WORKTREE_FOLDER_MISSING_MESSAGE,
} from '@shared/domain/session-worktree-messages'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const runGitMock = vi.hoisted(() => vi.fn())
const worktreeRoot = vi.hoisted(() => ({ current: '' }))

vi.mock('../session-worktree-path', () => ({
  managedWorktreeRoot: () => worktreeRoot.current,
  managedWorktreeRoots: () => [worktreeRoot.current],
}))

vi.mock('../shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../shared')>()),
  runGit: runGitMock,
}))

const { getLocalVcsStatus } = await import('../vcs-status-service')

/*
 * QA round 5 (P6-14): a Session whose worktree folder was deleted kept "Loading branch…" while
 * the window retried a probe that could never succeed. Git cannot start in a folder that is gone,
 * so the probe now names that failure instead of reporting it as a retryable Git failure.
 */
describe('VCS status of a folder that no longer exists', () => {
  let home: string

  beforeEach(() => {
    home = mkdtempSync(path.join(tmpdir(), 'vcs-missing-'))
    worktreeRoot.current = path.join(home, '.openwaggle', 'worktrees')
    runGitMock.mockReset().mockResolvedValue({
      code: 1,
      stdout: '',
      stderr: 'spawn git ENOENT',
      executionFailed: true,
    })
  })
  afterEach(() => {
    rmSync(home, { recursive: true, force: true })
  })

  it('names a deleted managed worktree', async () => {
    const worktree = path.join(home, '.openwaggle', 'worktrees', 'proj', 'workspace-1')

    await expect(getLocalVcsStatus(worktree)).resolves.toEqual({
      ok: false,
      code: 'folder-missing',
      message: SESSION_WORKTREE_FOLDER_MISSING_MESSAGE,
    })
  })

  it('names any other deleted folder', async () => {
    await expect(getLocalVcsStatus(path.join(home, 'gone'))).resolves.toEqual({
      ok: false,
      code: 'folder-missing',
      message: SESSION_FOLDER_MISSING_MESSAGE,
    })
  })

  it('keeps a Git failure in a folder that exists retryable', async () => {
    await expect(getLocalVcsStatus(home)).resolves.toMatchObject({ ok: false, code: 'unknown' })
  })
})
