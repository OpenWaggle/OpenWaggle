import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createGitWorktree } from '../worktree'

const tempDirs: string[] = []

function git(cwd: string, args: readonly string[]) {
  return execFileSync(
    'git',
    ['-c', 'user.name=OpenWaggle Test', '-c', 'user.email=test@openwaggle.local', ...args],
    { cwd, encoding: 'utf8' },
  )
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('createGitWorktree requireNewBranch', () => {
  it('refuses with branch-exists instead of silently attaching when requireNewBranch is true', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'openwaggle-wt-require-new-'))
    tempDirs.push(root)
    const repo = path.join(root, 'repo')
    const worktreePath = path.join(root, 'wt')

    git(root, ['init', '--initial-branch=main', repo])
    writeFileSync(path.join(repo, 'README.md'), 'hello\n')
    git(repo, ['add', 'README.md'])
    git(repo, ['commit', '-m', 'init'])
    git(repo, ['branch', 'feat/already-exists'])

    const result = await createGitWorktree(
      repo,
      { path: worktreePath, branch: 'feat/already-exists', baseRef: 'main' },
      { requireNewBranch: true },
    )

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.code).toBe('branch-exists')
    }
  })
})
