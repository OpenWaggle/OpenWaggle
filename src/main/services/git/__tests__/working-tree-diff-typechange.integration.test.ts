import { rm, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { getGitBranchDiff, getGitDiff, getGitStatus } from '../status-service'
import { createRepositoryWithWorktree, git } from './commit.test-harness'
import { repositoryStatus } from './repository-status.test-support'

const REAL_GIT_TEST_TIMEOUT_MS = 60_000

/**
 * A type change as one modification: both modes, then one hunk holding the old side's lines and
 * the new side's, each with its own missing-newline marker, as the diff library reads a change.
 */
const FILE_TO_SYMLINK_PATCH = [
  'diff --git a/link.txt b/link.txt',
  'old mode 100644',
  'new mode 120000',
  'index ce01362..4cbb553',
  '--- a/link.txt',
  '+++ b/link.txt',
  '@@ -1 +1 @@',
  '-hello',
  '+target.txt',
  '\\ No newline at end of file',
  '',
].join('\n')
const SYMLINK_TO_FILE_PATCH = [
  'diff --git a/sym.txt b/sym.txt',
  'old mode 120000',
  'new mode 100644',
  'index 4cbb553..814f4a4',
  '--- a/sym.txt',
  '+++ b/sym.txt',
  '@@ -1 +1,2 @@',
  '-target.txt',
  '\\ No newline at end of file',
  '+one',
  '+two',
  '',
].join('\n')

/** The patch of `file` in `files`. */
function patchOf(files: readonly { path: string; diff: string }[], file: string) {
  return files.find((row) => row.path === file)?.diff
}

function counts(files: readonly { path: string; additions: number; deletions: number }[]) {
  return files.map((file) => `${file.path} +${String(file.additions)} -${String(file.deletions)}`)
}

/**
 * A repository with `link.txt` (a file), `sym.txt` (a link to it), `bin.dat` (binary) and
 * `target.txt` committed; then each of the first three changes type in the working tree.
 */
async function repositoryWithTypeChanges() {
  const { repository } = await createRepositoryWithWorktree()
  const at = (name: string) => path.join(repository, name)
  await writeFile(at('target.txt'), 'target\n')
  await writeFile(at('link.txt'), 'hello\n')
  await symlink('target.txt', at('sym.txt'))
  await writeFile(at('bin.dat'), Buffer.from([0, 1, 2]))
  await git(repository, ['add', '--all'])
  await git(repository, ['commit', '-m', 'Files of each type'])
  await rm(at('link.txt'))
  await symlink('target.txt', at('link.txt'))
  await rm(at('sym.txt'))
  await writeFile(at('sym.txt'), 'one\ntwo\n')
  await rm(at('bin.dat'))
  await symlink('target.txt', at('bin.dat'))
  return repository
}

/*
 * Git prints a file whose type changed as two sections, its deletion and its creation, so the tree
 * had two rows of one path and the panel failed on CodeView's duplicate card id. Main did too in
 * any repository with a commit: it merged rows by path (`mergeDiffsByPath`) only before the first
 * commit.
 */
describe('a file whose type changed', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it('is one row in the working tree, with both sections and the counts Status gives', async () => {
    const repository = await repositoryWithTypeChanges()

    const diff = await getGitDiff(repository)
    const status = await getGitStatus(repository).then(repositoryStatus)

    if (!diff.ok) throw new Error(diff.message)
    expect(counts(diff.files)).toEqual(['bin.dat +0 -0', 'link.txt +1 -1', 'sym.txt +2 -1'])
    expect(counts(status.changedFiles)).toEqual(counts(diff.files))
    expect([status.additions, status.deletions]).toEqual([3, 2])
    expect(patchOf(diff.files, 'link.txt')).toBe(FILE_TO_SYMLINK_PATCH)
    expect(patchOf(diff.files, 'sym.txt')).toBe(SYMLINK_TO_FILE_PATCH)
    // A binary side makes the path binary, as `--numstat` and Status count it.
    expect(diff.files.find((file) => file.path === 'bin.dat')?.omitted).toBe('binary')
  })

  it('is modified in Status, staged or not, as the panel draws it', async () => {
    const repository = await repositoryWithTypeChanges()
    await git(repository, ['add', 'link.txt'])

    const status = await getGitStatus(repository).then(repositoryStatus)

    expect(
      status.changedFiles.map((file) => [file.path, file.status, file.staged, file.unstaged]),
    ).toEqual([
      ['bin.dat', 'modified', false, true],
      ['link.txt', 'modified', true, false],
      ['sym.txt', 'modified', false, true],
    ])
  })

  it('is one row once the type change is staged', async () => {
    const repository = await repositoryWithTypeChanges()
    await git(repository, ['add', '--all'])

    const diff = await getGitDiff(repository)

    if (!diff.ok) throw new Error(diff.message)
    expect(counts(diff.files)).toEqual(['bin.dat +0 -0', 'link.txt +1 -1', 'sym.txt +2 -1'])
  })

  it('is one row in the branch diff once committed', async () => {
    const repository = await repositoryWithTypeChanges()
    await git(repository, ['switch', '--create', 'feature'])
    await git(repository, ['add', '--all'])
    await git(repository, ['commit', '-m', 'Change types'])

    const diff = await getGitBranchDiff(repository, 'main')

    if (!diff.ok) throw new Error(diff.message)
    // A binary side makes the row binary, as numstat's `- -` and the working tree's row.
    expect(counts(diff.files)).toEqual(['bin.dat +0 -0', 'link.txt +1 -1', 'sym.txt +2 -1'])
    expect(diff.files.find((file) => file.path === 'bin.dat')?.omitted).toBe('binary')
    expect(patchOf(diff.files, 'link.txt')).toBe(FILE_TO_SYMLINK_PATCH)
    expect(patchOf(diff.files, 'sym.txt')).toBe(SYMLINK_TO_FILE_PATCH)
  })
})
