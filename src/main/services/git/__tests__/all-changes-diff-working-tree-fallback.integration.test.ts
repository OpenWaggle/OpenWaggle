import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { getGitAllChangesDiff } from '../status-untracked-stats'
import { createRepositoryWithWorktree, git } from './commit.test-harness'

describe('getGitAllChangesDiff working-tree fallback tags', () => {
  it('marks a branch with nothing past an explicit base as the working tree, without the Automatic claim', async () => {
    const { worktree } = await createRepositoryWithWorktree()
    await writeFile(path.join(worktree, 'seed.txt'), 'edited\n')

    const explicit = await getGitAllChangesDiff(worktree, 'main')

    expect(explicit.ok).toBe(true)
    if (!explicit.ok) return
    expect(explicit.showsWorkingTree).toBe(true)
    expect(explicit.automaticFellBackToWorkingTree).toBeUndefined()
    expect(explicit.resolvedBaseRef).toBeUndefined()
    expect(explicit.files.map((file) => file.path)).toEqual(['seed.txt'])
  })

  it('marks the same fallback for Automatic with the fallback claim and the resolved base', async () => {
    const { worktree } = await createRepositoryWithWorktree()
    await writeFile(path.join(worktree, 'seed.txt'), 'edited\n')

    const automatic = await getGitAllChangesDiff(worktree, '')

    expect(automatic.ok).toBe(true)
    if (!automatic.ok) return
    expect(automatic.showsWorkingTree).toBe(true)
    expect(automatic.automaticFellBackToWorkingTree).toBe(true)
    expect(automatic.resolvedBaseRef).toBe('main')
  })

  it('leaves a branch that is ahead of the base untagged', async () => {
    const { worktree } = await createRepositoryWithWorktree()
    await writeFile(path.join(worktree, 'feature.ts'), 'export const feature = 1\n')
    await git(worktree, ['add', 'feature.ts'])
    await git(worktree, ['commit', '-m', 'feature'])

    const ahead = await getGitAllChangesDiff(worktree, 'main')

    expect(ahead.ok).toBe(true)
    if (!ahead.ok) return
    expect(ahead.showsWorkingTree).toBeUndefined()
    expect(ahead.files.map((file) => file.path)).toEqual(['feature.ts'])
  })
})
