import { access, mkdir, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import { getGitDiff, getGitStatus } from '../status-service'
import { readRevertAllCandidate, revertAllConfirmed } from '../working-tree-revert'
import { createRepositoryWithWorktree, git } from './commit.test-harness'
import { repositoryStatus } from './repository-status.test-support'

const REAL_GIT_TEST_TIMEOUT_MS = 60_000

vi.mock('../untracked-files', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../untracked-files')>()
  return {
    ...actual,
    listUntrackedFiles: async (projectPath: string, limit?: number) => {
      if (ghost.listingFails) return null
      const listing = await actual.listUntrackedFiles(projectPath, limit)
      if (listing === null || !ghost.enabled) return listing
      // A file Git listed that is gone by the time it is read.
      return { paths: [...listing.paths, 'ghost.txt'], total: listing.total + 1 }
    },
  }
})

const ghost = { enabled: false, listingFails: false }

/** The tree lists what Status lists, with the line counts Status gives each file. */
async function expectTreeToMatchStatus(repository: string) {
  const diff = await getGitDiff(repository)
  if (!diff.ok) throw new Error(diff.message)
  const status = await getGitStatus(repository).then(repositoryStatus)
  const counts = (files: readonly { path: string; additions?: number; deletions?: number }[]) =>
    files.map((file) => `${file.path} +${String(file.additions)} -${String(file.deletions)}`).sort()
  expect(counts(diff.files)).toEqual(counts(status.changedFiles))
  return diff
}

async function exists(file: string) {
  return access(file).then(
    () => true,
    () => false,
  )
}

/** A tree with a tracked change, untracked files and a folder, an ignored file and a nested repository. */
async function mixedTree() {
  const { repository } = await createRepositoryWithWorktree()
  await writeFile(path.join(repository, '.gitignore'), '*.log\n')
  await git(repository, ['add', '.gitignore'])
  await git(repository, ['commit', '-m', 'Ignore logs'])
  await writeFile(path.join(repository, 'seed.txt'), 'changed\n')
  await writeFile(path.join(repository, 'loose.txt'), 'loose\n')
  await mkdir(path.join(repository, 'generated', 'deep'), { recursive: true })
  await writeFile(path.join(repository, 'generated', 'one.js'), 'one\n')
  await writeFile(path.join(repository, 'generated', 'deep', 'two.js'), 'two\n')
  await writeFile(path.join(repository, 'debug.log'), 'log\n')
  await mkdir(path.join(repository, 'nested'))
  await git(path.join(repository, 'nested'), ['init', '--initial-branch=main'])
  return repository
}

describe(
  'the files the Changes panel, Status and Revert all see',
  { timeout: REAL_GIT_TEST_TIMEOUT_MS },
  () => {
    it('are the same set: the panel lists what Status counts, and Revert all deletes what it lists', async () => {
      ghost.enabled = false
      const repository = await mixedTree()

      const status = await getGitStatus(repository).then(repositoryStatus)
      const diff = await getGitDiff(repository)
      if (!diff.ok) throw new Error(diff.message)
      const listed = diff.files.map((file) => file.path)

      expect(listed).toEqual(status.changedFiles.map((file) => file.path).sort())
      expect(status.filesChanged).toBe(listed.length)
      expect(listed).toEqual([
        'generated/deep/two.js',
        'generated/one.js',
        'loose.txt',
        'nested/',
        'seed.txt',
      ])

      const candidate = await readRevertAllCandidate(repository)
      const reverted = await Effect.runPromise(
        revertAllConfirmed(repository, candidate.fingerprint),
      )
      expect(reverted.ok).toBe(true)
      // Every untracked file the panel listed is gone; what it did not list (ignored, nested) stays.
      for (const file of ['generated/deep/two.js', 'generated/one.js', 'loose.txt']) {
        expect(await exists(path.join(repository, file))).toBe(false)
      }
      expect(await exists(path.join(repository, 'debug.log'))).toBe(true)
      expect(await exists(path.join(repository, 'nested', '.git'))).toBe(true)
    })

    it('gives a file that went away between the listing and the read a row, not an error', async () => {
      ghost.enabled = true
      const repository = await mixedTree()

      const diff = await getGitDiff(repository)
      ghost.enabled = false

      if (!diff.ok) throw new Error(diff.message)
      expect(diff.files.find((file) => file.path === 'ghost.txt')).toMatchObject({
        omitted: 'unreadable',
        additions: 0,
      })
      expect(diff.files.find((file) => file.path === 'loose.txt')?.diff).toContain('+loose')
    })

    it('agrees with Status on a file moved without Git', async () => {
      // Status and the commit dialog see a deleted file and an untracked one, not a rename.
      const repository = await mixedTree()
      await writeFile(path.join(repository, 'moving.txt'), 'one\ntwo\nthree\n')
      await git(repository, ['add', 'moving.txt'])
      await git(repository, ['commit', '-m', 'A file to move'])
      await rename(path.join(repository, 'moving.txt'), path.join(repository, 'moved.txt'))

      await expectTreeToMatchStatus(repository)
    })

    /*
     * `git status` does not report `?? thing/` for an untracked folder that replaced the deleted
     * tracked file `thing`, so Status, seeing no untracked entry, counted none of its files.
     */
    it('agrees with Status on an untracked folder that replaced a deleted tracked file', async () => {
      const { repository } = await createRepositoryWithWorktree()
      await writeFile(path.join(repository, 'thing'), 'thing\n')
      await git(repository, ['add', 'thing'])
      await git(repository, ['commit', '-m', 'A file a folder replaces'])
      await rm(path.join(repository, 'thing'))
      await mkdir(path.join(repository, 'thing'))
      await writeFile(path.join(repository, 'thing', 'inner.txt'), 'one\ntwo\n')

      const diff = await expectTreeToMatchStatus(repository)

      expect(diff.files.map((file) => file.path)).toEqual(['thing', 'thing/inner.txt'])
    })

    /* The same for an unmerged file: porcelain shows `UU conflicted`, not `?? conflicted/`. */
    it('agrees with Status on an untracked folder that replaced an unmerged file', async () => {
      const { repository } = await createRepositoryWithWorktree()
      await writeFile(path.join(repository, 'conflicted'), 'base\n')
      await git(repository, ['add', 'conflicted'])
      await git(repository, ['commit', '-m', 'A file both sides change'])
      await git(repository, ['checkout', '-b', 'theirs'])
      await writeFile(path.join(repository, 'conflicted'), 'theirs\n')
      await git(repository, ['commit', '-am', 'Theirs'])
      await git(repository, ['checkout', 'main'])
      await writeFile(path.join(repository, 'conflicted'), 'ours\n')
      await git(repository, ['commit', '-am', 'Ours'])
      await git(repository, ['merge', 'theirs']).catch(() => undefined)
      expect(await git(repository, ['status', '--porcelain'])).toBe('UU conflicted\n')
      await rm(path.join(repository, 'conflicted'))
      await mkdir(path.join(repository, 'conflicted'))
      await writeFile(path.join(repository, 'conflicted', 'inner.txt'), 'inner\n')

      const diff = await expectTreeToMatchStatus(repository)

      expect(diff.files.map((file) => file.path)).toContain('conflicted/inner.txt')
    })

    it('agrees with Status on a file taken out of the index but kept on disk', async () => {
      const repository = await mixedTree()
      await writeFile(path.join(repository, 'kept.txt'), 'kept\n')
      await git(repository, ['add', 'kept.txt'])
      await git(repository, ['commit', '-m', 'A file to untrack'])
      await git(repository, ['rm', '--cached', '--quiet', 'kept.txt'])

      const diff = await expectTreeToMatchStatus(repository)

      const row = diff.files.find((file) => file.path === 'kept.txt')
      expect(row?.omitted).toBeUndefined()
      // One row holds both sides Git lists, the staged deletion and the untracked file.
      expect(row?.diff).toContain('\n-kept\n+kept\n')
      // Status names the row by the staged deletion.
      const status = await getGitStatus(repository).then(repositoryStatus)
      expect(status.changedFiles.find((file) => file.path === 'kept.txt')?.status).toBe('deleted')
    })

    it('says so when the untracked files could not be listed', async () => {
      const repository = await mixedTree()
      ghost.listingFails = true

      const diff = await getGitDiff(repository)
      ghost.listingFails = false

      if (!diff.ok) throw new Error(diff.message)
      expect(diff.untrackedUnavailable).toBe(true)
      expect(diff.files.map((file) => file.path)).toEqual(['seed.txt'])
    })
  },
)
