import { access, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { mutateWorkingTreeItem } from '../working-tree-item-mutations'
import { createRepositoryWithWorktree, git } from './commit.test-harness'

async function exists(filePath: string) {
  try {
    await access(filePath)
    return true
  } catch {
    return false
  }
}

async function commitFiles(worktree: string, files: Readonly<Record<string, string>>) {
  for (const [name, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(worktree, name)), { recursive: true })
    await writeFile(path.join(worktree, name), content)
  }
  await git(worktree, ['add', '--', ...Object.keys(files)])
  await git(worktree, ['commit', '-m', 'add files'])
}

describe('working-tree item mutations treat paths literally', () => {
  it('stages only the file whose name contains glob characters', async () => {
    const { worktree } = await createRepositoryWithWorktree()
    await commitFiles(worktree, { 'filea.txt': 'a\n', 'file[ab].txt': 'bracket\n' })
    await writeFile(path.join(worktree, 'filea.txt'), 'a edited\n')
    await writeFile(path.join(worktree, 'file[ab].txt'), 'bracket edited\n')

    const staged = await mutateWorkingTreeItem(worktree, {
      action: 'stage-file',
      filePath: 'file[ab].txt',
    })
    expect(staged.ok).toBe(true)
    expect((await git(worktree, ['diff', '--cached', '--name-only'])).trim()).toBe('file[ab].txt')

    const unstaged = await mutateWorkingTreeItem(worktree, {
      action: 'unstage-file',
      filePath: 'file[ab].txt',
    })
    expect(unstaged.ok).toBe(true)
    expect((await git(worktree, ['diff', '--cached', '--name-only'])).trim()).toBe('')
  })

  it('reverts only the bracketed tracked file and leaves its glob match alone', async () => {
    const { worktree } = await createRepositoryWithWorktree()
    await commitFiles(worktree, { 'filea.txt': 'a\n', 'file[ab].txt': 'bracket\n' })
    await writeFile(path.join(worktree, 'filea.txt'), 'a edited\n')
    await writeFile(path.join(worktree, 'file[ab].txt'), 'bracket edited\n')

    const reverted = await mutateWorkingTreeItem(worktree, {
      action: 'revert-file',
      filePath: 'file[ab].txt',
    })
    expect(reverted.ok).toBe(true)
    expect((await git(worktree, ['status', '--porcelain'])).trim()).toBe('M filea.txt')
  })

  it('never expands a wildcard path into a repository-wide delete', async () => {
    const { worktree } = await createRepositoryWithWorktree()
    await writeFile(path.join(worktree, 'keep.txt'), 'untracked\n')

    for (const filePath of ['*', ':(glob)**', 'kee?.txt']) {
      const result = await mutateWorkingTreeItem(worktree, { action: 'revert-file', filePath })
      expect(result.ok).toBe(false)
    }

    expect(await exists(path.join(worktree, 'keep.txt'))).toBe(true)
    expect(await exists(path.join(worktree, 'seed.txt'))).toBe(true)
  })

  it('refuses to revert an untracked directory and keeps its contents', async () => {
    const { worktree } = await createRepositoryWithWorktree()
    await mkdir(path.join(worktree, 'scratch'), { recursive: true })
    await writeFile(path.join(worktree, 'scratch', 'one.txt'), '1\n')
    await writeFile(path.join(worktree, 'scratch', 'two.txt'), '2\n')

    const result = await mutateWorkingTreeItem(worktree, {
      action: 'revert-file',
      filePath: 'scratch',
    })

    expect(result.ok).toBe(false)
    expect(await exists(path.join(worktree, 'scratch', 'one.txt'))).toBe(true)
    expect(await exists(path.join(worktree, 'scratch', 'two.txt'))).toBe(true)
  })

  it('still reverts an untracked file with glob characters without touching its siblings', async () => {
    const { worktree } = await createRepositoryWithWorktree()
    await writeFile(path.join(worktree, 'page[id].tsx'), 'new\n')
    await writeFile(path.join(worktree, 'pagei.tsx'), 'sibling\n')

    const result = await mutateWorkingTreeItem(worktree, {
      action: 'revert-file',
      filePath: 'page[id].tsx',
    })

    expect(result.ok).toBe(true)
    expect(await exists(path.join(worktree, 'page[id].tsx'))).toBe(false)
    expect(await exists(path.join(worktree, 'pagei.tsx'))).toBe(true)
  })
})
