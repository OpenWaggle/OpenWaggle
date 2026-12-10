import { rm, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { getGitBranchDiff } from '../status-service'
import { createRepositoryWithWorktree, git } from './commit.test-harness'

const REAL_GIT_TEST_TIMEOUT_MS = 60_000
/** U+2028 and U+2029 are line separators to JavaScript, not to Git. */
const TEXT_NAME = 'n\u2028diff --git a\u2029me.txt'
const BINARY_NAME = 'x\u2028@@y.bin'

/*
 * The Branch diff read a path with `/ b\/(.+)$/`, whose `.` stops at U+2028, so it fell back to the
 * whole header ("a/n… b/n…"); it split sections at a multiline "^diff --git ", which a name can
 * hold after U+2028; and the merge's hunk start, a multiline "^@@", ended a header inside the name
 * "x\u2028@@y.bin", above its binary line, so the binary file a symlink replaced became text.
 */
describe('the Branch diff of files named with line separators', () => {
  it(
    'names each file by its path, with numstat counts',
    { timeout: REAL_GIT_TEST_TIMEOUT_MS },
    async () => {
      const { repository } = await createRepositoryWithWorktree()
      const at = (name: string) => path.join(repository, name)
      await writeFile(at('target.txt'), 'target\n')
      await writeFile(at(TEXT_NAME), 'one\n')
      await writeFile(at(BINARY_NAME), Buffer.from([0, 1, 2]))
      await git(repository, ['add', '--all'])
      await git(repository, ['commit', '-m', 'Files named with line separators'])
      await git(repository, ['switch', '--create', 'feature'])
      await writeFile(at(TEXT_NAME), 'two\n')
      await rm(at(BINARY_NAME))
      await symlink('target.txt', at(BINARY_NAME))
      await git(repository, ['add', '--all'])
      await git(repository, ['commit', '-m', 'Change them'])

      const diff = await getGitBranchDiff(repository, 'main')

      if (!diff.ok) throw new Error(diff.message)
      expect(
        diff.files.map((file) => [file.path, file.additions, file.deletions, file.omitted]),
      ).toEqual([
        [TEXT_NAME, 1, 1, undefined],
        [BINARY_NAME, 0, 0, 'binary'],
      ])
    },
  )
})
