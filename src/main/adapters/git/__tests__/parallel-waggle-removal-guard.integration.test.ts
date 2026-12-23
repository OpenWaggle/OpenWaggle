import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { snapshotRemovalBlocker } from '../parallel-waggle-removal-guard'
import {
  createRepository,
  dirtyRepository,
  git,
  removeTemporaryFolders,
  temporaryFolder,
  TEST_TIMEOUT_MS,
} from './parallel-waggle-git.test-support'

afterEach(removeTemporaryFolders)

/** The repository's worktree of a new branch, as a member's managed worktree is. */
async function worktreeOf(repository: string, name: string) {
  const folder = path.join(await temporaryFolder(), name)
  await git(repository, ['worktree', 'add', '-b', name, folder])
  return folder
}

async function repositoryWithSubmodule() {
  const library = await createRepository()
  const repository = await createRepository()
  await git(repository, [
    '-c',
    'protocol.file.allow=always',
    'submodule',
    'add',
    library,
    'vendor/library',
  ])
  await git(repository, ['commit', '-m', 'Add the submodule'])
  return repository
}

describe('snapshotRemovalBlocker', { timeout: TEST_TIMEOUT_MS }, () => {
  it('lets a worktree go whose changes a snapshot holds', async () => {
    const { repository } = await dirtyRepository()
    const worktree = await worktreeOf(repository, 'plain')
    await writeFile(path.join(worktree, 'seed.txt'), 'changed\n')
    await writeFile(path.join(worktree, 'untracked.txt'), 'new\n')
    expect(await snapshotRemovalBlocker(worktree)).toBeNull()
  })

  it.each(['--skip-worktree', '--assume-unchanged'])(
    'keeps a worktree with an edit in a file marked %s',
    async (flag) => {
      const repository = await createRepository()
      const worktree = await worktreeOf(repository, 'flagged')
      await git(worktree, ['update-index', flag, 'seed.txt'])
      await writeFile(path.join(worktree, 'seed.txt'), 'hidden edit\n')
      expect(await snapshotRemovalBlocker(worktree)).toContain('seed.txt')
    },
  )

  it('lets a worktree go whose flagged file was not edited', async () => {
    const repository = await createRepository()
    const worktree = await worktreeOf(repository, 'flagged-clean')
    await git(worktree, ['update-index', '--skip-worktree', 'seed.txt'])
    expect(await snapshotRemovalBlocker(worktree)).toBeNull()
  })

  it('keeps a worktree whose submodule holds uncommitted work', async () => {
    const repository = await repositoryWithSubmodule()
    const worktree = await worktreeOf(repository, 'with-submodule')
    await git(worktree, ['-c', 'protocol.file.allow=always', 'submodule', 'update', '--init'])
    await writeFile(
      path.join(worktree, 'vendor', 'library', 'seed.txt'),
      'edited in the submodule\n',
    )
    expect(await snapshotRemovalBlocker(worktree)).toContain('vendor/library')
  })

  it('keeps a worktree with a Git repository of its own in an ignored folder', async () => {
    const repository = await createRepository()
    await writeFile(path.join(repository, '.gitignore'), 'scratch/\n')
    await git(repository, ['add', '.gitignore'])
    await git(repository, ['commit', '-m', 'Ignore scratch'])
    const worktree = await worktreeOf(repository, 'nested')
    const scratch = path.join(worktree, 'scratch')
    await mkdir(scratch, { recursive: true })
    await git(scratch, ['init'])
    expect(await snapshotRemovalBlocker(worktree)).toContain('scratch')
  })

  it('keeps a worktree with an untracked Git repository of its own', async () => {
    const repository = await createRepository()
    const worktree = await worktreeOf(repository, 'untracked-nested')
    const cloned = path.join(worktree, 'cloned-repo')
    await mkdir(cloned, { recursive: true })
    await git(cloned, ['init'])
    await writeFile(path.join(cloned, 'notes.txt'), 'local commits\n')
    await git(cloned, ['add', 'notes.txt'])
    await git(cloned, [
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.com',
      'commit',
      '-m',
      'Nested commit',
    ])
    expect(await snapshotRemovalBlocker(worktree)).toContain('cloned-repo')
  })
})
