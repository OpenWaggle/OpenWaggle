import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { listGitBranches } from '../branch-list'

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

describe('listGitBranches against real Git repositories', () => {
  it('detects non-main remote HEAD symref, hides bare remote HEAD, and sorts default first', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'openwaggle-branch-list-'))
    tempDirs.push(root)
    const bareRemote = path.join(root, 'remote.git')
    const seed = path.join(root, 'seed')
    const clone = path.join(root, 'clone')

    git(root, ['init', '--bare', '--initial-branch=develop', bareRemote])
    git(root, ['clone', bareRemote, seed])
    writeFileSync(path.join(seed, 'README.md'), 'hello\n')
    git(seed, ['add', 'README.md'])
    git(seed, ['commit', '-m', 'init'])
    git(seed, ['push', '-u', 'origin', 'develop'])
    git(seed, ['checkout', '-b', 'main'])
    writeFileSync(path.join(seed, 'README.md'), 'main\n')
    git(seed, ['commit', '-am', 'main branch'])
    git(seed, ['push', '-u', 'origin', 'main'])
    git(bareRemote, ['symbolic-ref', 'HEAD', 'refs/heads/develop'])

    git(root, ['clone', bareRemote, clone])
    git(clone, ['checkout', '-b', 'feat/work'])
    writeFileSync(path.join(clone, 'feat.txt'), 'wip\n')
    git(clone, ['add', 'feat.txt'])
    git(clone, ['commit', '-m', 'wip'])

    const result = await listGitBranches(clone)

    expect(result.currentBranch).toBe('feat/work')
    expect(result.branches[0]).toMatchObject({ name: 'develop', isDefault: true, isRemote: false })
    expect(result.branches.some((branch) => branch.name === 'origin')).toBe(false)
    expect(result.branches.some((branch) => branch.fullName.endsWith('/HEAD'))).toBe(false)
  })

  it('reports worktreePath on branches checked out in linked worktrees', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'openwaggle-branch-list-wt-'))
    tempDirs.push(root)
    const repo = path.join(root, 'repo')
    const linked = path.join(root, 'linked-wt')

    git(root, ['init', '--initial-branch=main', repo])
    writeFileSync(path.join(repo, 'README.md'), 'hello\n')
    git(repo, ['add', 'README.md'])
    git(repo, ['commit', '-m', 'init'])
    git(repo, ['worktree', 'add', '-b', 'ow/active-wt', linked, 'main'])

    const result = await listGitBranches(repo)
    const wtBranch = result.branches.find((branch) => branch.name === 'ow/active-wt')
    const mainBranch = result.branches.find((branch) => branch.name === 'main')

    expect(wtBranch?.worktreePath).toBeTruthy()
    expect(wtBranch?.worktreePath?.endsWith('linked-wt')).toBe(true)
    expect(mainBranch?.worktreePath).toBeTruthy()
  })
})
