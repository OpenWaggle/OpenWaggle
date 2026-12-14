import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  addSubmodule,
  createHandoffRepository,
  git,
  REAL_GIT_TEST_TIMEOUT_MS,
} from '../../../adapters/__tests__/workspace-handoff-git.test-support'
import { getGitDiff, getGitStatus } from '../status-service'
import { repositoryStatus } from './repository-status.test-support'

/*
 * QA round 19 of #610. A path that is a staged deletion and an untracked file at once (after
 * `git rm --cached`, or a submodule replaced by a file not added yet) is two entries to Git,
 * `D  a.txt` and `?? a.txt`. The Working tree and Status showed the deletion alone: the file on
 * disk was neither shown nor counted. Its one row now holds both sides, and counts both.
 */
describe('a staged deletion with an untracked file at its path', () => {
  let temporaryRoot = ''
  let repository = ''

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  /** The row of `name` in the Working tree and in Status, with Status's totals. */
  async function sides(name: string) {
    const [diff, status] = await Promise.all([
      getGitDiff(repository),
      getGitStatus(repository).then(repositoryStatus),
    ])
    if (!diff.ok) throw new Error(diff.message)
    const rows = diff.files.filter((file) => file.path === name)
    const entry = status.changedFiles.find((file) => file.path === name)
    return {
      rows: rows.map((row) => [row.additions, row.deletions, row.omitted]),
      patch: rows[0]?.diff ?? '',
      status: [entry?.status, entry?.additions, entry?.deletions],
      totals: [status.additions, status.deletions],
    }
  }

  it(
    'shows and counts both sides of a file taken out of the index and edited',
    async () => {
      await fs.writeFile(path.join(repository, 'a.txt'), 'one\ntwo\n')
      await git(repository, ['add', 'a.txt'])
      await git(repository, ['commit', '-m', 'a.txt'])
      await git(repository, ['rm', '--cached', '--quiet', 'a.txt'])
      await fs.writeFile(path.join(repository, 'a.txt'), 'one\ntwo\nthree\n')
      expect(await git(repository, ['status', '--porcelain'])).toBe('D  a.txt\n?? a.txt')

      const counted = await sides('a.txt')

      expect(counted.rows).toEqual([[3, 2, undefined]])
      expect(counted.patch).toContain('\n@@ -1,2 +1,3 @@\n-one\n-two\n+one\n+two\n+three\n')
      // One file mode on both sides: no mode change to show.
      expect(counted.patch).not.toContain('\nold mode ')
      expect(counted.status).toEqual(['deleted', 3, 2])
      expect(counted.totals).toEqual([3, 2])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'shows and counts the file that replaced a submodule before it is added',
    async () => {
      await addSubmodule({ temporaryRoot, repository })
      await git(repository, ['rm', '--cached', '--quiet', 'lib'])
      await fs.rm(path.join(repository, 'lib'), { recursive: true, force: true })
      await fs.writeFile(path.join(repository, 'lib'), 'x\ny\n')
      expect(await git(repository, ['status', '--porcelain', '--', 'lib'])).toBe('D  lib\n?? lib')

      const counted = await sides('lib')

      // A submodule's side is no lines of a file, as everywhere else.
      expect(counted.rows).toEqual([[2, 0, undefined]])
      expect(counted.patch).toContain('\n+x\n+y\n')
      expect(counted.status).toEqual(['deleted', 2, 0])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  /*
   * Review round 5 of #610. With a binary side the tree's row is binary and counts none, as Git
   * counts a binary path, while Status added the text side's lines: a deleted text file showed -2.
   */
  it.each([
    ['a text file the index lost, now binary on disk', 'one\ntwo\n', Buffer.from([0x62, 0, 1])],
    ['a binary file the index lost, now text on disk', Buffer.from([0x62, 0, 1]), 'x\ny\nz\n'],
  ])(
    'counts none for %s, in the tree and in Status',
    async (_case, committed, onDisk) => {
      await fs.writeFile(path.join(repository, 'a.dat'), committed)
      await git(repository, ['add', 'a.dat'])
      await git(repository, ['commit', '-m', 'a.dat'])
      await git(repository, ['rm', '--cached', '--quiet', 'a.dat'])
      await fs.writeFile(path.join(repository, 'a.dat'), onDisk)

      const counted = await sides('a.dat')

      expect(counted.rows).toEqual([[0, 0, 'binary']])
      expect(counted.status).toEqual(['deleted', 0, 0])
      expect(counted.totals).toEqual([0, 0])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
