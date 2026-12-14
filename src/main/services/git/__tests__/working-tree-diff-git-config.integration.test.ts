import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { getGitDiff, getGitStatus } from '../status-service'
import {
  createRepositoryWithSubmodule,
  createRepositoryWithWorktree,
  git,
} from './commit.test-harness'
import { repositoryStatus } from './repository-status.test-support'

const REAL_GIT_TEST_TIMEOUT_MS = 60_000

async function rowsAndStatus(repository: string) {
  const result = await getGitDiff(repository)
  if (!result.ok) throw new Error(`The diff failed: ${result.message}`)
  const status = await getGitStatus(repository).then(repositoryStatus)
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

    it('shows a binary file through the person’s text conversion, tracked and untracked', async () => {
      // `cat -v` turns the NUL byte that makes Git call these files binary into `^@`.
      const { repository } = await createRepositoryWithWorktree()
      await writeFile(path.join(repository, '.gitattributes'), '*.dat diff=visible\n')
      await writeFile(path.join(repository, 'kept.dat'), 'before\0\n')
      await git(repository, ['add', '--all'])
      await git(repository, ['commit', '-m', 'A binary file'])
      await git(repository, ['config', 'diff.visible.textconv', 'cat -v'])
      await writeFile(path.join(repository, 'kept.dat'), 'after\0\n')
      await writeFile(path.join(repository, 'new.dat'), 'fresh\0\n')

      const { rows } = await rowsAndStatus(repository)

      const kept = rows.find((row) => row.path === 'kept.dat')
      const fresh = rows.find((row) => row.path === 'new.dat')
      expect(kept?.omitted).toBeUndefined()
      expect(kept?.diff).toContain('\n-before^@\n+after^@\n')
      expect(fresh?.omitted).toBeUndefined()
      expect(fresh?.diff).toContain('\n+fresh^@\n')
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

    it('counts a text file whose line reads like a dirty submodule', async () => {
      const { repository } = await createRepositoryWithWorktree()
      const line = `Subproject commit ${'a'.repeat(40)}`
      await writeFile(path.join(repository, 'saved.patch'), `${line}\n`)
      await git(repository, ['add', 'saved.patch'])
      await git(repository, ['commit', '-m', 'A saved patch'])
      await writeFile(path.join(repository, 'saved.patch'), `${line}-dirty\n`)

      const counts = await treeAndStatusCounts(repository)

      expect(counts.tree).toEqual(['saved.patch +1 -1'])
      expect(counts.status).toEqual(counts.tree)
    })

    it.each([undefined, 'all', 'dirty', 'untracked', 'none'])(
      'lists a submodule with untracked or modified content as Status does, diff.ignoreSubmodules=%s',
      async (value) => {
        const repository = await createRepositoryWithSubmodule()
        if (value !== undefined) await git(repository, ['config', 'diff.ignoreSubmodules', value])
        await writeFile(path.join(repository, 'library', 'untracked.txt'), 'untracked\n')
        const onlyUntracked = await treeAndStatusCounts(repository)
        await writeFile(path.join(repository, 'library', 'lib.txt'), 'lib changed\n')
        const modified = await treeAndStatusCounts(repository)

        expect(onlyUntracked.tree).toEqual(onlyUntracked.status)
        expect(modified.tree).toEqual(modified.status)
      },
    )

    /*
     * Git ends lines only at LF; a multiline `^index ` also matched after the U+2028 in this
     * path's `diff --git` line, so the dirty-only submodule kept the `-dirty` line's +1 -1.
     */
    it('counts a dirty-only submodule whose path holds U+2028 before "index " as Status does', async () => {
      const submodule = 'sub\u2028index x'
      const repository = await createRepositoryWithSubmodule(submodule)
      await writeFile(path.join(repository, submodule, 'lib.txt'), 'lib changed\n')

      const counts = await treeAndStatusCounts(repository)

      expect(counts.tree).toEqual([`${submodule} +0 -0`])
      expect(counts.status).toEqual(counts.tree)
    })

    it('counts lines as the tree does with diff.relative and a project opened at a subfolder', async () => {
      const { repository } = await createRepositoryWithWorktree()
      await mkdir(path.join(repository, 'sub'))
      await writeFile(path.join(repository, 'sub', 'a.txt'), 'one\n')
      await git(repository, ['add', '--all'])
      await git(repository, ['commit', '-m', 'A subfolder'])
      await git(repository, ['config', 'diff.relative', 'true'])
      await writeFile(path.join(repository, 'sub', 'a.txt'), 'one\ntwo\n')

      const status = await getGitStatus(path.join(repository, 'sub')).then(repositoryStatus)

      expect(status.changedFiles.map((file) => [file.path, file.additions])).toEqual([
        ['sub/a.txt', 1],
      ])
    })
  },
)

/** Each changed file of the tree and of Status, with its line counts. */
async function treeAndStatusCounts(repository: string) {
  const result = await getGitDiff(repository)
  if (!result.ok) throw new Error(`The diff failed: ${result.message}`)
  const status = await getGitStatus(repository).then(repositoryStatus)
  const counts = (files: readonly { path: string; additions: number; deletions: number }[]) =>
    files.map((file) => `${file.path} +${String(file.additions)} -${String(file.deletions)}`).sort()
  return { tree: counts(result.files), status: counts(status.changedFiles) }
}
