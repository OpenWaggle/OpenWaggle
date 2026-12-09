import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { getGitDiff, getGitStatus } from '../status-service'
import { createRepositoryWithWorktree, git } from './commit.test-harness'

const REAL_GIT_TEST_TIMEOUT_MS = 60_000

async function rowsAndStatus(repository: string) {
  const result = await getGitDiff(repository)
  if (!result.ok) throw new Error(`The diff failed: ${result.message}`)
  const status = await getGitStatus(repository)
  return {
    rows: result.files,
    paths: result.files.map((file) => file.path),
    statusPaths: status.changedFiles.map((file) => file.path).sort(),
  }
}

/*
 * The panel reads Git's diff output, so a person's own diff settings must not change what it
 * reads: the prefixes, colour, the submodule format and text conversion are pinned.
 */
describe(
  'the working-tree diff under a person’s Git settings',
  { timeout: REAL_GIT_TEST_TIMEOUT_MS },
  () => {
    it('names a file whose path contains " b/" once', async () => {
      const { repository } = await createRepositoryWithWorktree()
      await mkdir(path.join(repository, 'Plan b'))
      await writeFile(path.join(repository, 'Plan b', 'notes.md'), 'notes\n')

      const { rows, paths, statusPaths } = await rowsAndStatus(repository)

      expect(paths).toEqual(['Plan b/notes.md'])
      expect(paths).toEqual(statusPaths)
      expect(rows[0]?.diff).toContain('\n+notes\n')
    })

    it.each([
      ['diff.mnemonicPrefix', 'true'],
      ['diff.noprefix', 'true'],
      ['color.diff', 'always'],
      ['color.ui', 'always'],
      ['diff.relative', 'true'],
      ['diff.suppressBlankEmpty', 'true'],
    ])('reads the same rows with %s=%s', async (key, value) => {
      const { repository } = await createRepositoryWithWorktree()
      await git(repository, ['config', key, value])
      await writeFile(path.join(repository, 'seed.txt'), 'seed\n\nchanged\n')
      await writeFile(path.join(repository, 'new.txt'), 'new\n')

      const { rows, paths, statusPaths } = await rowsAndStatus(repository)

      expect(paths).toEqual(['new.txt', 'seed.txt'])
      expect(paths).toEqual(statusPaths)
      expect(rows.map((row) => [row.additions, row.deletions])).toEqual([
        [1, 0],
        [2, 0],
      ])
      expect(rows[0]?.diff).toContain('\n+new\n')
      expect(rows[1]?.diff).toContain('\n+changed\n')
    })

    it('shows the file, not a text conversion of it', async () => {
      const { repository } = await createRepositoryWithWorktree()
      await writeFile(path.join(repository, '.gitattributes'), '*.txt diff=shout\n')
      await git(repository, ['config', 'diff.shout.textconv', 'tr a-z A-Z <'])
      await writeFile(path.join(repository, 'seed.txt'), 'seed changed\n')
      await writeFile(path.join(repository, 'new.txt'), 'quiet\n')

      const { rows } = await rowsAndStatus(repository)

      expect(rows.find((row) => row.path === 'seed.txt')?.diff).toContain('\n+seed changed\n')
      expect(rows.find((row) => row.path === 'new.txt')?.diff).toContain('\n+quiet\n')
    })

    it('lists a submodule with untracked content under diff.submodule=log', async () => {
      const { repository } = await createRepositoryWithWorktree()
      const library = path.join(repository, 'library-source')
      await mkdir(library)
      await git(library, ['init', '--initial-branch=main'])
      await writeFile(path.join(library, 'lib.txt'), 'lib\n')
      await git(library, ['add', 'lib.txt'])
      await git(library, ['-c', 'user.name=T', '-c', 'user.email=t@e', 'commit', '-m', 'Library'])
      await git(repository, [
        '-c',
        'protocol.file.allow=always',
        'submodule',
        'add',
        library,
        'library',
      ])
      await git(repository, ['commit', '-m', 'Add the library'])
      await git(repository, ['config', 'diff.submodule', 'log'])
      await writeFile(path.join(repository, 'library', 'inside.txt'), 'inside\n')

      const { paths, statusPaths } = await rowsAndStatus(repository)

      expect(paths).toEqual(['library', 'library-source/'])
      expect(paths).toEqual(statusPaths)
    })
  },
)
