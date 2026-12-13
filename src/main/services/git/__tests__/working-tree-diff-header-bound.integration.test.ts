import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { getGitDiff } from '../status-service'
import { createRepositoryWithWorktree, git } from './commit.test-harness'

const FILES = 60

vi.mock('../bounded-diff-parse', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../bounded-diff-parse')>()),
  // About 20 rows of headers.
  WORKING_TREE_DIFF_HEADER_BUDGET: 4_000,
}))

/*
 * Rows carry headers outside the content budget, so a change to very many files could pass the
 * Local Session message limit. Past the header budget the answer is the old diff-too-large.
 */
describe('the working-tree diff of a change to very many files', { timeout: 60_000 }, () => {
  it('answers diff-too-large instead of a list that could pass the message limit', async () => {
    const { repository } = await createRepositoryWithWorktree()
    const names = Array.from(
      { length: FILES },
      (_, index) => `file-${String(index).padStart(3, '0')}.txt`,
    )
    await Promise.all(names.map((name) => writeFile(path.join(repository, name), 'one\n')))
    await git(repository, ['add', '--all'])
    await git(repository, ['commit', '-m', 'Many files'])
    await Promise.all(names.map((name) => writeFile(path.join(repository, name), 'two\n')))

    const result = await getGitDiff(repository)

    expect(result).toMatchObject({ ok: false, code: 'diff-too-large' })
  })
})
