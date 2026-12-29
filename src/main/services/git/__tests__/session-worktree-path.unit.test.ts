import path from 'node:path'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { afterEach, describe, expect, it } from 'vitest'
import { publishSettingsStoreState } from '../../../store/authoritative-settings'
import {
  managedWorktreeRoot,
  managedWorktreeRoots,
  resolveWorkspaceWorktreePath,
} from '../session-worktree-path'

afterEach(() => {
  publishSettingsStoreState(false, DEFAULT_SETTINGS, false)
})

describe('session-worktree-path', () => {
  it('defaults to ~/.openwaggle/worktrees and expands ~ in configuredRoot', () => {
    const home = '/Users/tester'
    expect(managedWorktreeRoot(home, null)).toBe(path.join(home, '.openwaggle', 'worktrees'))
    expect(managedWorktreeRoot(home, '~/dev/worktrees')).toBe(
      path.resolve(path.join(home, 'dev/worktrees')),
    )
    expect(managedWorktreeRoot(home, '/Volumes/fast/wt')).toBe(path.resolve('/Volumes/fast/wt'))
  })

  it('ignores relative configuredRoot values and falls back to the default root', () => {
    const home = '/Users/tester'
    expect(managedWorktreeRoot(home, 'relative/worktrees')).toBe(
      path.join(home, '.openwaggle', 'worktrees'),
    )
    expect(managedWorktreeRoots(home, '/Volumes/fast/wt')).toEqual([
      path.resolve('/Volumes/fast/wt'),
      path.join(home, '.openwaggle', 'worktrees'),
    ])
  })

  it('uses deterministic folderName when provided', () => {
    expect(
      resolveWorkspaceWorktreePath('/Users/tester/repo', 'ws-1', {
        configuredRoot: '/Volumes/fast/wt',
        folderName: 'fix-sidebar-abcd1234',
      }),
    ).toBe(path.join(path.resolve('/Volumes/fast/wt'), 'repo', 'fix-sidebar-abcd1234'))
  })

  it('tracks authoritative settings worktreesDirectory updates and resets when not ready', () => {
    const home = '/Users/tester'
    publishSettingsStoreState(
      true,
      { ...DEFAULT_SETTINGS, worktreesDirectory: '/Volumes/auth/wt' },
      false,
    )
    expect(managedWorktreeRoot(home)).toBe(path.resolve('/Volumes/auth/wt'))
    expect(managedWorktreeRoots(home)).toEqual([
      path.resolve('/Volumes/auth/wt'),
      path.join(home, '.openwaggle', 'worktrees'),
    ])

    publishSettingsStoreState(false, DEFAULT_SETTINGS, false)
    expect(managedWorktreeRoot(home)).toBe(path.join(home, '.openwaggle', 'worktrees'))
  })
})
