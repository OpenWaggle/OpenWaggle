import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { getGitAllChangesDiff } from '../status-untracked-stats'
import { getGitStatus } from '../status-service'
import {
  isSafeRepoRelativePath,
  mutateWorkingTreeItem,
  patchTargetsOnlyFile,
} from '../working-tree-item-mutations'
import { createRepositoryWithWorktree, git } from './commit.test-harness'
import { repositoryStatus } from './repository-status.test-support'

function twoHunkPatchForSecondHunk() {
  return [
    'diff --git a/multi.txt b/multi.txt',
    '--- a/multi.txt',
    '+++ b/multi.txt',
    '@@ -10,1 +10,1 @@',
    '-line-10',
    '+line-10-edited',
    '',
  ].join('\n')
}

describe('working-tree item mutations and all-changes diff', () => {
  it('stages, unstages, and reverts individual tracked and untracked files', async () => {
    const { worktree } = await createRepositoryWithWorktree()
    await writeFile(path.join(worktree, 'README.md'), 'updated content\n')
    await writeFile(path.join(worktree, 'scratch.txt'), 'temp\n')

    const stageTracked = await mutateWorkingTreeItem(worktree, {
      action: 'stage-file',
      filePath: 'README.md',
    })
    expect(stageTracked.ok).toBe(true)
    const afterStage = await getGitStatus(worktree).then(repositoryStatus)
    expect(afterStage.changedFiles.find((f) => f.path === 'README.md')).toMatchObject({
      staged: true,
      unstaged: false,
    })

    const unstageTracked = await mutateWorkingTreeItem(worktree, {
      action: 'unstage-file',
      filePath: 'README.md',
    })
    expect(unstageTracked.ok).toBe(true)
    const afterUnstage = await getGitStatus(worktree).then(repositoryStatus)
    expect(afterUnstage.changedFiles.find((f) => f.path === 'README.md')).toMatchObject({
      staged: false,
      unstaged: true,
    })

    const revertTracked = await mutateWorkingTreeItem(worktree, {
      action: 'revert-file',
      filePath: 'README.md',
    })
    expect(revertTracked.ok).toBe(true)

    const revertUntracked = await mutateWorkingTreeItem(worktree, {
      action: 'revert-file',
      filePath: 'scratch.txt',
    })
    expect(revertUntracked.ok).toBe(true)

    const afterRevert = await getGitStatus(worktree).then(repositoryStatus)
    expect(afterRevert.clean).toBe(true)
  })

  it('stages, unstages, and reverts a single hunk without touching other hunks', async () => {
    const { worktree } = await createRepositoryWithWorktree()
    const baseLines = Array.from({ length: 12 }, (_, idx) => `line-${String(idx + 1)}`)
    await writeFile(path.join(worktree, 'multi.txt'), `${baseLines.join('\n')}\n`)
    await git(worktree, ['add', 'multi.txt'])
    await git(worktree, ['commit', '-m', 'add multi.txt'])

    const editedLines = [...baseLines]
    editedLines[0] = 'line-1-edited'
    editedLines[9] = 'line-10-edited'
    await writeFile(path.join(worktree, 'multi.txt'), `${editedLines.join('\n')}\n`)

    const patch = twoHunkPatchForSecondHunk()
    const staged = await mutateWorkingTreeItem(worktree, {
      action: 'stage-hunk',
      filePath: 'multi.txt',
      patch,
    })
    expect(staged.ok).toBe(true)
    const cachedDiff = await git(worktree, ['diff', '--cached', '--', 'multi.txt'])
    expect(cachedDiff).toContain('+line-10-edited')
    expect(cachedDiff).not.toContain('+line-1-edited')

    const unstaged = await mutateWorkingTreeItem(worktree, {
      action: 'unstage-hunk',
      filePath: 'multi.txt',
      patch,
    })
    expect(unstaged.ok).toBe(true)
    expect(await git(worktree, ['diff', '--cached', '--', 'multi.txt'])).toBe('')

    const reverted = await mutateWorkingTreeItem(worktree, {
      action: 'revert-hunk',
      filePath: 'multi.txt',
      patch,
    })
    expect(reverted.ok).toBe(true)
    const content = await readFile(path.join(worktree, 'multi.txt'), 'utf8')
    expect(content).toContain('line-1-edited')
    expect(content).toContain('line-10\n')
    expect(content).not.toContain('line-10-edited')
  })

  it('reverts a staged hunk from both the index and the working tree', async () => {
    const { worktree } = await createRepositoryWithWorktree()
    const baseLines = Array.from({ length: 12 }, (_, idx) => `line-${String(idx + 1)}`)
    await writeFile(path.join(worktree, 'multi.txt'), `${baseLines.join('\n')}\n`)
    await git(worktree, ['add', 'multi.txt'])
    await git(worktree, ['commit', '-m', 'add multi.txt'])

    const editedLines = [...baseLines]
    editedLines[9] = 'line-10-edited'
    await writeFile(path.join(worktree, 'multi.txt'), `${editedLines.join('\n')}\n`)
    await git(worktree, ['add', 'multi.txt'])

    const reverted = await mutateWorkingTreeItem(worktree, {
      action: 'revert-hunk',
      filePath: 'multi.txt',
      patch: twoHunkPatchForSecondHunk(),
    })
    expect(reverted.ok).toBe(true)
    expect(await git(worktree, ['diff', '--cached', '--', 'multi.txt'])).toBe('')
    expect(await readFile(path.join(worktree, 'multi.txt'), 'utf8')).toContain('line-10\n')
  })

  it('resolves the repository root when invoked from a subdirectory checkout', async () => {
    const { worktree } = await createRepositoryWithWorktree()
    const subdir = path.join(worktree, 'packages', 'app')
    await mkdir(subdir, { recursive: true })
    await writeFile(path.join(subdir, 'nested.txt'), 'hello\n')

    const staged = await mutateWorkingTreeItem(subdir, {
      action: 'stage-file',
      filePath: 'packages/app/nested.txt',
    })
    expect(staged.ok).toBe(true)
    const status = await getGitStatus(subdir).then(repositoryStatus)
    expect(status.changedFiles.find((f) => f.path === 'packages/app/nested.txt')).toMatchObject({
      staged: true,
    })
  })

  it('refuses path traversal, dot/directory paths, Windows paths, and multi-file or rename patches', async () => {
    const { worktree } = await createRepositoryWithWorktree()
    for (const badPath of [
      '../outside.txt',
      '..\\outside.txt',
      'C:secret.txt',
      '/etc/passwd',
      '.',
      './README.md',
      'src/.',
      'src//app.ts',
      'src/',
    ]) {
      expect(isSafeRepoRelativePath(badPath)).toBe(false)
      const result = await mutateWorkingTreeItem(worktree, {
        action: 'revert-file',
        filePath: badPath,
      })
      expect(result.ok).toBe(false)
    }

    const mismatched = await mutateWorkingTreeItem(worktree, {
      action: 'revert-hunk',
      filePath: 'README.md',
      patch: twoHunkPatchForSecondHunk(),
    })
    expect(mismatched.ok).toBe(false)

    // Post-hunk traditional unified header injection without `diff --git` must be rejected.
    const postHunkInjection = [
      twoHunkPatchForSecondHunk().trimEnd(),
      '--- a/other.txt',
      '+++ b/other.txt',
      '@@ -1,1 +1,1 @@',
      '-x',
      '+y',
      '',
    ].join('\n')
    expect(patchTargetsOnlyFile(postHunkInjection, 'multi.txt')).toBe(false)

    // Rename headers must be rejected for single-file hunk patches.
    const renamePatch = [
      'diff --git a/multi.txt b/multi.txt',
      'rename from multi.txt',
      'rename to other.txt',
      '--- a/multi.txt',
      '+++ b/multi.txt',
      '@@ -1,1 +1,1 @@',
      '-a',
      '+b',
    ].join('\n')
    expect(patchTargetsOnlyFile(renamePatch, 'multi.txt')).toBe(false)
  })

  it('combines committed branch changes, working-tree edits, and untracked files in getGitAllChangesDiff and status.branchChanges', async () => {
    const { worktree } = await createRepositoryWithWorktree()
    const defaultBranch = (await git(worktree, ['branch', '--show-current'])).trim()

    // On the default branch, Automatic `All` falls back to working tree and status.branchChanges is undefined.
    const onDefaultDiff = await getGitAllChangesDiff(worktree, '')
    expect(onDefaultDiff.ok).toBe(true)
    if (onDefaultDiff.ok) {
      expect(onDefaultDiff.automaticFellBackToWorkingTree).toBe(true)
    }
    const onDefaultStatus = await getGitStatus(worktree).then(repositoryStatus)
    expect(onDefaultStatus.branchChanges).toBeUndefined()

    await git(worktree, ['checkout', '-b', 'feat/all-scope'])
    await writeFile(path.join(worktree, 'committed.ts'), 'export const committed = 1\n')
    await git(worktree, ['add', 'committed.ts'])
    await git(worktree, ['commit', '-m', 'add committed file'])

    await writeFile(path.join(worktree, 'README.md'), 'working tree edit\n')
    await writeFile(path.join(worktree, 'untracked.ts'), 'export const fresh = true\n')

    const allDiff = await getGitAllChangesDiff(worktree, defaultBranch)
    expect(allDiff.ok).toBe(true)
    if (!allDiff.ok) return
    expect(allDiff.files.map((file) => file.path).sort()).toEqual([
      'README.md',
      'committed.ts',
      'untracked.ts',
    ])

    const featureStatus = await getGitStatus(worktree).then(repositoryStatus)
    expect(featureStatus.branchChanges).toMatchObject({
      filesChanged: 3,
      additions: 3,
    })
  })
})
