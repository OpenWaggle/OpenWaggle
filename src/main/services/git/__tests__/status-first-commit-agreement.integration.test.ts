import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { getGitDiff, getGitStatus } from '../status-service'
import { git } from './commit.test-harness'
import { repositoryStatus } from './repository-status.test-support'

const REAL_GIT_TEST_TIMEOUT_MS = 60_000
let repository: string | null = null

afterEach(async () => {
  if (repository !== null) await rm(repository, { recursive: true, force: true })
  repository = null
})

function counts(files: readonly { path: string; additions: number; deletions: number }[]) {
  return files.map((file) => `${file.path} +${String(file.additions)} -${String(file.deletions)}`)
}

/*
 * Before the first commit there is no HEAD. The Working tree list compares the working tree with
 * the empty tree; Status added the staged numstat to the unstaged one, so a staged file edited
 * again counted both edits (+3 -1 where the file has 2 lines) and Status, the header and the
 * commit dialog disagreed with the tree.
 */
describe('before the first commit', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it('Status counts each file as the Working tree list does', async () => {
    repository = await mkdtemp(path.join(tmpdir(), 'openwaggle-first-commit-'))
    await git(repository, ['init', '--initial-branch=main'])
    await writeFile(path.join(repository, 'x.txt'), 'one\ntwo\nthree\n')
    await writeFile(path.join(repository, 'y.txt'), 'a\n')
    await git(repository, ['add', 'x.txt', 'y.txt'])
    await writeFile(path.join(repository, 'x.txt'), 'one\ntwo\n')
    await rm(path.join(repository, 'y.txt'))
    await symlink('x.txt', path.join(repository, 'y.txt'))

    const diff = await getGitDiff(repository)
    const status = await getGitStatus(repository).then(repositoryStatus)

    if (!diff.ok) throw new Error(diff.message)
    expect(counts(diff.files)).toEqual(['x.txt +2 -0', 'y.txt +1 -0'])
    expect(counts(status.changedFiles)).toEqual(counts(diff.files))
    expect([status.additions, status.deletions]).toEqual([3, 0])
  })
})
