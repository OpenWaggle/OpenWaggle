import { appendFile, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getGitDiff, getGitStatus } from '../status-service'
import { createRepositoryWithWorktree, git } from './commit.test-harness'

const REAL_GIT_TEST_TIMEOUT_MS = 60_000
/** One more than the paths a retry leaves out. */
const TOO_MANY_FILTERED = 1_001

afterEach(() => {
  vi.unstubAllEnvs()
})

/**
 * A repository whose tracked `*.bin` files need a required clean filter that fails, as with
 * git-lfs missing on the Host, with `filtered` of them committed before the filter broke.
 */
async function repositoryWithBrokenTrackedFilter(filtered: readonly string[]) {
  const { repository } = await createRepositoryWithWorktree()
  await writeFile(path.join(repository, '.gitattributes'), '*.bin filter=broken\n')
  await writeFile(path.join(repository, 'other.txt'), 'one\n')
  for (const name of filtered) {
    await mkdir(path.dirname(path.join(repository, name)), { recursive: true })
    await writeFile(path.join(repository, name), 'data\n')
  }
  await git(repository, ['add', '--all'])
  await git(repository, ['commit', '-m', 'Filtered data'])
  await git(repository, ['config', 'filter.broken.clean', 'false'])
  await git(repository, ['config', 'filter.broken.required', 'true'])
  return repository
}

function counts(files: readonly { path: string; additions: number; deletions: number }[]) {
  return files.map((file) => `${file.path} +${String(file.additions)} -${String(file.deletions)}`)
}

/*
 * A modified tracked file under a required clean filter that fails ended `git diff`, and with it
 * the whole Working tree list ("Could not load this diff" with Git's stderr), while Status still
 * counted. Its files are now rows that could not be read, and the other files keep their lines.
 */
describe(
  'the Working tree list with a tracked file under a failing clean filter',
  { timeout: REAL_GIT_TEST_TIMEOUT_MS },
  () => {
    it('lists the filter’s files as unreadable and the rest with their lines, as Status counts them', async () => {
      vi.stubEnv('LC_ALL', 'de_DE.UTF-8')
      const repository = await repositoryWithBrokenTrackedFilter(['data.bin'])
      await appendFile(path.join(repository, 'data.bin'), 'changed\n')
      await appendFile(path.join(repository, 'other.txt'), 'two\n')
      await writeFile(path.join(repository, 'notes.txt'), 'note\n')

      const diff = await getGitDiff(repository)
      const status = await getGitStatus(repository)

      if (!diff.ok) throw new Error(diff.message)
      expect(
        diff.files.map(({ path: entry, omitted }) => ({ entry, omitted: omitted ?? null })),
      ).toEqual([
        { entry: 'data.bin', omitted: 'unreadable' },
        { entry: 'notes.txt', omitted: null },
        { entry: 'other.txt', omitted: null },
      ])
      expect(diff.files[0]?.diff).not.toContain('new file mode')
      expect(counts(diff.files)).toEqual(['data.bin +0 -0', 'notes.txt +1 -0', 'other.txt +1 -0'])
      expect(counts(status.changedFiles)).toEqual(counts(diff.files))
    })

    it('agrees with Status in a project opened at a subfolder, under a pattern anchored above it', async () => {
      const { repository } = await createRepositoryWithWorktree()
      const project = path.join(repository, 'packages', 'app')
      await mkdir(path.join(project, 'public'), { recursive: true })
      await writeFile(
        path.join(repository, '.gitattributes'),
        'packages/app/public/*.bin filter=broken\n',
      )
      await writeFile(path.join(project, 'public', 'data.bin'), 'data\n')
      await writeFile(path.join(project, 'other.txt'), 'one\n')
      await git(repository, ['add', '--all'])
      await git(repository, ['commit', '-m', 'Filtered data in a package'])
      await git(repository, ['config', 'filter.broken.clean', 'false'])
      await git(repository, ['config', 'filter.broken.required', 'true'])
      await appendFile(path.join(project, 'public', 'data.bin'), 'changed\n')
      await appendFile(path.join(project, 'other.txt'), 'two\n')

      const diff = await getGitDiff(project)
      const status = await getGitStatus(project)

      if (!diff.ok) throw new Error(diff.message)
      expect(counts(diff.files)).toEqual([
        'packages/app/other.txt +1 -0',
        'packages/app/public/data.bin +0 -0',
      ])
      expect(counts(status.changedFiles)).toEqual(counts(diff.files))
    })

    it('still fails when more of the filter’s files changed than a retry leaves out', async () => {
      const names = Array.from(
        { length: TOO_MANY_FILTERED },
        (_, index) => `data/f${String(index)}.bin`,
      )
      const repository = await repositoryWithBrokenTrackedFilter(names)
      for (const name of names) await appendFile(path.join(repository, name), 'changed\n')

      const diff = await getGitDiff(repository)

      expect(diff).toMatchObject({ ok: false, code: 'unknown' })
    })
  },
)
