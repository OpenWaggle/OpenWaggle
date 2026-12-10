import { rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { getGitBranchDiff } from '../status-service'
import { createRepositoryWithWorktree, git } from './commit.test-harness'

const REAL_GIT_TEST_TIMEOUT_MS = 60_000

interface Row {
  readonly path: string
  readonly additions: number
  readonly deletions: number
}

/** Each row's path and counts, in code-unit order. */
function counted(rows: readonly Row[]) {
  return rows
    .map((row) => [row.path, row.additions, row.deletions] as const)
    .toSorted(([left], [right]) => (left < right ? -1 : 1))
}

/** Commits `before` on main, then `after` on a feature branch, and reads the Branch diff. */
async function branchRows(
  before: Readonly<Record<string, string>>,
  after: (at: (name: string) => string) => Promise<void>,
) {
  const { repository } = await createRepositoryWithWorktree()
  const at = (name: string) => path.join(repository, name)
  for (const [name, text] of Object.entries(before)) await writeFile(at(name), text)
  await git(repository, ['add', '--all'])
  await git(repository, ['commit', '-m', 'Before'])
  await git(repository, ['switch', '--create', 'feature'])
  await after(at)
  await git(repository, ['add', '--all'])
  await git(repository, ['commit', '-m', 'After'])
  const diff = await getGitBranchDiff(repository, 'main')
  if (!diff.ok) throw new Error(diff.message)
  return counted(diff.files)
}

describe("the Branch diff's paths", { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  /*
   * Git C-quotes these names even with core.quotePath=false (`"a/tab\there.txt"`), and the Branch
   * tab took the whole quoted header for the path. Windows cannot name a file so.
   */
  it.skipIf(process.platform === 'win32')('unquotes the names Git quotes', async () => {
    const names = ['\u0001ctl.txt', 'back\\slash.txt', 'quote"name.txt', 'tab\there.txt']
    const rows = await branchRows(
      { ...Object.fromEntries(names.map((name) => [name, 'one\n'])), 'tab\tmove.txt': 'r\n' },
      async (at) => {
        for (const name of names) await writeFile(at(name), 'two\n')
        await rename(at('tab\tmove.txt'), at('tab\tmoved.txt'))
      },
    )

    expect(rows).toEqual([...names.map((name) => [name, 1, 1]), ['tab\tmoved.txt', 0, 0]])
  })
})
