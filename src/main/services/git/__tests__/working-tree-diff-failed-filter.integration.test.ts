import { appendFile, mkdir, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getGitDiff, getGitStatus } from '../status-service'
import { createRepositoryWithWorktree, git } from './commit.test-harness'

const REAL_GIT_TEST_TIMEOUT_MS = 60_000
/** A modification time well before any index write, so no file is racily clean. */
const PAST = new Date('2020-01-01T00:00:00Z')
/** The paths a retry leaves out at most, and one more. */
const MOST_FILTERED = 1_000
const TOO_MANY_FILTERED = 1_001
/** Folders and a name of about 590 bytes together: 1,000 such exclusions pass 512 KiB. */
const LONG_FOLDER_LENGTH = 200
const LONG_NAME_LENGTH = 170

/** `count` paths of 47 characters, as a project's assets are named. */
function ordinaryPaths(count: number) {
  return Array.from(
    { length: count },
    (_, index) => `data/an-ordinary-folder-name/an-assets-${String(index).padStart(4, '0')}.bin`,
  )
}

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

    /*
     * The exclusions' length cap was Windows' on every platform, so 450 such files failed on macOS.
     * Elsewhere it is half of macOS's argument space: these 1,000 take about 70 KB.
     */
    it('lists as many of the filter’s files as a retry leaves out, at an ordinary path length', async () => {
      const names = ordinaryPaths(MOST_FILTERED)
      const repository = await repositoryWithBrokenTrackedFilter(names)
      for (const name of names) await appendFile(path.join(repository, name), 'changed\n')
      await appendFile(path.join(repository, 'other.txt'), 'two\n')

      const diff = await getGitDiff(repository)

      if (!diff.ok) throw new Error(diff.message)
      expect(diff.files.filter((file) => file.omitted === 'unreadable')).toHaveLength(MOST_FILTERED)
      expect(counts(diff.files.filter((file) => file.omitted === undefined))).toEqual([
        'other.txt +1 -0',
      ])
    })

    // The same paths, one more: within the length cap, so the count is what keeps the failure.
    it('still fails when more of the filter’s files changed than a retry leaves out', async () => {
      const names = ordinaryPaths(TOO_MANY_FILTERED)
      const repository = await repositoryWithBrokenTrackedFilter(names)
      for (const name of names) await appendFile(path.join(repository, name), 'changed\n')

      const diff = await getGitDiff(repository)

      expect(diff).toMatchObject({ ok: false, code: 'unknown' })
      expect(diff.ok ? '' : diff.message).toContain("clean filter 'broken' failed")
    })

    /*
     * The exclusions are arguments, and a command line has a cap (Node's spawn throws past it), so
     * they are capped by their length too: as many files as a retry leaves out, with long paths,
     * keep the first failure, with Git's message, as too many files do.
     */
    it('still fails, with Git’s message, when the paths to leave out are too long together', async () => {
      const folder = `data/${'d'.repeat(LONG_FOLDER_LENGTH)}/${'e'.repeat(LONG_FOLDER_LENGTH)}`
      const names = Array.from(
        { length: MOST_FILTERED },
        (_, index) => `${folder}/f${String(index)}-${'x'.repeat(LONG_NAME_LENGTH)}.bin`,
      )
      const repository = await repositoryWithBrokenTrackedFilter(names)
      for (const name of names) await appendFile(path.join(repository, name), 'changed\n')

      const diff = await getGitDiff(repository)

      expect(diff).toMatchObject({ ok: false, code: 'unknown' })
      expect(diff.ok ? '' : diff.message).toContain("clean filter 'broken' failed")
    })
  },
)

/** Writes `content` to `file` with a modification time Git trusts. */
async function writePast(repository: string, file: string, content: string) {
  await mkdir(path.dirname(path.join(repository, file)), { recursive: true })
  await writeFile(path.join(repository, file), content)
  await utimes(path.join(repository, file), PAST, PAST)
}

/** A repository with `files` committed under `*.bin filter=broken`, the filter still working. */
async function repositoryWithFilterFiles(files: Readonly<Record<string, string>>) {
  const { repository } = await createRepositoryWithWorktree()
  await writePast(repository, '.gitattributes', '*.bin filter=broken\n')
  for (const [file, content] of Object.entries(files)) await writePast(repository, file, content)
  await git(repository, ['add', '--all'])
  await git(repository, ['commit', '-m', 'Filter files'])
  return repository
}

async function breakFilter(repository: string) {
  await git(repository, ['config', 'filter.broken.clean', 'false'])
  await git(repository, ['config', 'filter.broken.required', 'true'])
}

/** The tree and Status list the same paths with the same counts, and the same totals. */
async function treeAgreeingWithStatus(repository: string) {
  const diff = await getGitDiff(repository)
  if (!diff.ok) throw new Error(diff.message)
  const status = await getGitStatus(repository)
  const sum = (key: 'additions' | 'deletions') =>
    diff.files.reduce((total, file) => total + file[key], 0)
  expect(counts(status.changedFiles)).toEqual(counts(diff.files))
  expect([status.additions, status.deletions]).toEqual([sum('additions'), sum('deletions')])
  const omitted = (file: string) => diff.files.find((row) => row.path === file)?.omitted ?? null
  return { diff, omitted }
}

/*
 * The retry left out every file of the failed filter that differs from HEAD, and a literal
 * exclusion also matched a folder of that name. Only the files whose working copy Git must read
 * through the filter are left out now, each matched as a file.
 */
describe(
  'the retry without a failing clean filter leaves out only what Git must read',
  { timeout: REAL_GIT_TEST_TIMEOUT_MS },
  () => {
    it('keeps a filter file staged while the filter worked', async () => {
      const repository = await repositoryWithFilterFiles({
        'data.bin': 'data\n',
        'staged.bin': 's\n',
      })
      await writePast(repository, 'staged.bin', 's\nmore\n')
      await git(repository, ['add', 'staged.bin'])
      await breakFilter(repository)
      await appendFile(path.join(repository, 'data.bin'), 'changed\n')

      const { diff, omitted } = await treeAgreeingWithStatus(repository)

      expect(counts(diff.files)).toEqual(['data.bin +0 -0', 'staged.bin +1 -0'])
      expect([omitted('data.bin'), omitted('staged.bin')]).toEqual(['unreadable', null])
    })

    it('keeps a staged rename of a filter file as one rename', async () => {
      const repository = await repositoryWithFilterFiles({
        'data.bin': 'data\n',
        'moved.bin': 'one\ntwo\nthree\n',
      })
      await git(repository, ['mv', 'moved.bin', 'renamed.bin'])
      await breakFilter(repository)
      await appendFile(path.join(repository, 'data.bin'), 'changed\n')

      const { diff, omitted } = await treeAgreeingWithStatus(repository)

      expect(counts(diff.files)).toEqual(['data.bin +0 -0', 'renamed.bin +0 -0'])
      expect(omitted('renamed.bin')).toBeNull()
      expect(diff.files.find((row) => row.path === 'renamed.bin')?.diff).toContain(
        'rename from moved.bin',
      )
    })

    it('keeps the deletion of a tracked folder a filter file of the same name replaced', async () => {
      const repository = await repositoryWithFilterFiles({ 'data.bin/inner.txt': 'a\nb\n' })
      await git(repository, ['rm', '-r', '--quiet', 'data.bin'])
      await writePast(repository, 'data.bin', 'file\n')
      await git(repository, ['add', 'data.bin'])
      await breakFilter(repository)
      await appendFile(path.join(repository, 'data.bin'), 'changed\n')

      const { diff, omitted } = await treeAgreeingWithStatus(repository)

      expect(counts(diff.files)).toEqual(['data.bin +0 -0', 'data.bin/inner.txt +0 -2'])
      expect(omitted('data.bin')).toBe('unreadable')
      expect(diff.files.find((row) => row.path === 'data.bin')?.diff).toContain('new file mode')
    })

    /*
     * The exclusion escapes the name's last character. Split by UTF-16 unit, an emoji's two
     * surrogates were split by the backslash, each half reached Git as U+FFFD and the exclusion
     * matched nothing, so the retry failed as the first run had.
     */
    it('leaves out a filter file whose name ends in an emoji', async () => {
      const repository = await repositoryWithFilterFiles({
        'assets/logo😀': 'logo\n',
        'other.txt': 'one\n',
      })
      await writePast(repository, '.gitattributes', 'assets/** filter=broken\n')
      await git(repository, ['add', '.gitattributes'])
      await git(repository, ['commit', '-m', 'Filter the assets'])
      await breakFilter(repository)
      await appendFile(path.join(repository, 'assets/logo😀'), 'changed\n')
      await appendFile(path.join(repository, 'other.txt'), 'two\n')

      const { diff, omitted } = await treeAgreeingWithStatus(repository)

      expect(counts(diff.files)).toEqual(['assets/logo😀 +0 -0', 'other.txt +1 -0'])
      expect(omitted('assets/logo😀')).toBe('unreadable')
    })

    /*
     * Git compares a pathspec's text with each path before it matches it as a pattern, so the
     * exclusion `data.bi\\n` also left out a changed file literally named `data.bi\\n`.
     */
    it('keeps a changed file named as the exclusion of a filter file reads', async () => {
      const twin = 'data.bi\\n'
      const repository = await repositoryWithFilterFiles({ 'data.bin': 'data\n', [twin]: 'a\n' })
      await breakFilter(repository)
      await appendFile(path.join(repository, 'data.bin'), 'changed\n')
      await appendFile(path.join(repository, twin), 'b\n')

      const { diff, omitted } = await treeAgreeingWithStatus(repository)

      expect(counts(diff.files)).toEqual(['data.bi\\n +1 -0', 'data.bin +0 -0'])
      expect([omitted('data.bin'), omitted(twin)]).toEqual(['unreadable', null])
    })

    /*
     * Git's literal comparison also takes the pattern's text as a folder, so the exclusion
     * `data.bi\\n` left out a changed file under a folder of that name. No such name on Windows.
     */
    it.skipIf(process.platform === 'win32')(
      'keeps a changed file under a folder named as the exclusion of a filter file',
      async () => {
        const inner = 'data.bi\\n/inner.txt'
        const repository = await repositoryWithFilterFiles({ 'data.bin': 'data\n', [inner]: 'a\n' })
        await breakFilter(repository)
        await appendFile(path.join(repository, 'data.bin'), 'changed\n')
        await appendFile(path.join(repository, inner), 'b\n')

        const { diff, omitted } = await treeAgreeingWithStatus(repository)

        expect(counts(diff.files)).toEqual(['data.bi\\n/inner.txt +1 -0', 'data.bin +0 -0'])
        expect([omitted('data.bin'), omitted(inner)]).toEqual(['unreadable', null])
      },
    )

    it('keeps a filter file a symlink replaced, which no filter reads', async () => {
      const repository = await repositoryWithFilterFiles({
        'data.bin': 'data\n',
        'link.bin': 'link\n',
      })
      await rm(path.join(repository, 'link.bin'))
      await symlink('data.bin', path.join(repository, 'link.bin'))
      await breakFilter(repository)
      await appendFile(path.join(repository, 'data.bin'), 'changed\n')

      const { diff, omitted } = await treeAgreeingWithStatus(repository)

      expect([omitted('data.bin'), omitted('link.bin')]).toEqual(['unreadable', null])
      expect(counts(diff.files)).toEqual(['data.bin +0 -0', 'link.bin +1 -1'])
    })
  },
)
