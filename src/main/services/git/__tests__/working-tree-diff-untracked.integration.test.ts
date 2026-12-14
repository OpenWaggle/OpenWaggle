import { mkdir, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { GitDiffSuccess } from '@shared/types/git'
import { describe, expect, it } from 'vitest'
import { getGitDiff, getGitStatus } from '../status-service'
import { UNTRACKED_DIFF_FILE_LIMIT, WORKING_TREE_DIFF_BUDGET } from '../bounded-diff-parse'
import { createRepositoryWithWorktree, git } from './commit.test-harness'
import { repositoryStatus } from './repository-status.test-support'

const REAL_GIT_TEST_TIMEOUT_MS = 60_000
const PADDING_LINE = 'line of text padding padding padding padding padding\n'

async function workingTreeDiff(repository: string) {
  const result = await getGitDiff(repository)
  if (!result.ok) throw new Error(`The diff failed: ${result.message}`)
  return result
}

function fileOf(result: GitDiffSuccess, filePath: string) {
  const file = result.files.find((entry) => entry.path === filePath)
  if (file === undefined) throw new Error(`${filePath} is not listed.`)
  return file
}

/*
 * A file Git does not track yet is part of the working tree's changes: Status counts it, the commit
 * dialog lists it and Revert all deletes it, so the Changes panel lists it too (Question 32).
 */
describe('the working-tree diff of untracked files', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it('lists an untracked file as a new file with its content as additions', async () => {
    const { repository } = await createRepositoryWithWorktree()
    await writeFile(path.join(repository, 'notes.md'), 'first\nsecond\n')

    const file = fileOf(await workingTreeDiff(repository), 'notes.md')

    expect(file.omitted).toBeUndefined()
    expect(file.additions).toBe(2)
    expect(file.deletions).toBe(0)
    expect(file.diff).toContain('\nnew file mode 100644\n')
    expect(file.diff).toContain('\n+first\n+second\n')
  })

  it('lists the files of an untracked folder and leaves ignored files out', async () => {
    const { repository } = await createRepositoryWithWorktree()
    await writeFile(path.join(repository, '.gitignore'), 'build/\n*.log\n')
    await git(repository, ['add', '.gitignore'])
    await git(repository, ['commit', '-m', 'Ignore build output'])
    await mkdir(path.join(repository, 'src', 'deep'), { recursive: true })
    await mkdir(path.join(repository, 'build'))
    await writeFile(path.join(repository, 'src', 'a.ts'), 'a\n')
    await writeFile(path.join(repository, 'src', 'deep', 'b.ts'), 'b\n')
    await writeFile(path.join(repository, 'build', 'out.js'), 'out\n')
    await writeFile(path.join(repository, 'debug.log'), 'log\n')

    const result = await workingTreeDiff(repository)

    expect(result.files.map((file) => file.path)).toEqual(['src/a.ts', 'src/deep/b.ts'])
    expect(result.untrackedNotListed).toBeUndefined()
  })

  it('lists an oversized file without its content and keeps the other files', async () => {
    const { repository } = await createRepositoryWithWorktree()
    const lines = Math.ceil((WORKING_TREE_DIFF_BUDGET * 2) / PADDING_LINE.length)
    await writeFile(path.join(repository, 'big.txt'), PADDING_LINE.repeat(lines))
    await writeFile(path.join(repository, 'seed.txt'), 'seed changed\n')
    await writeFile(path.join(repository, 'small.txt'), 'small\n')

    const result = await workingTreeDiff(repository)

    const big = fileOf(result, 'big.txt')
    expect(big.omitted).toBe('too-large')
    expect(big.diff).not.toContain('@@')
    expect(big.diff).toContain('\nnew file mode ')
    expect(fileOf(result, 'seed.txt').diff).toContain('+seed changed')
    expect(fileOf(result, 'small.txt').diff).toContain('+small')
  })

  it('lists a tracked file whose change passes the budget without content, not as a failure', async () => {
    const { repository } = await createRepositoryWithWorktree()
    // Each version below Git's size threshold, so Git diffs it as text; together past the budget.
    const lines = Math.floor((WORKING_TREE_DIFF_BUDGET * 3) / 4 / PADDING_LINE.length)
    await writeFile(path.join(repository, 'seed.txt'), PADDING_LINE.repeat(lines))
    await git(repository, ['add', 'seed.txt'])
    await git(repository, ['commit', '-m', 'Large file'])
    await writeFile(path.join(repository, 'seed.txt'), PADDING_LINE.toUpperCase().repeat(lines))

    const seed = fileOf(await workingTreeDiff(repository), 'seed.txt')

    expect(seed.omitted).toBe('too-large')
    expect(seed.additions).toBeGreaterThan(0)
    expect(seed.deletions).toBeGreaterThan(0)
  })

  it('lists a binary untracked file without content', async () => {
    const { repository } = await createRepositoryWithWorktree()
    await writeFile(
      path.join(repository, 'image.png'),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 0]),
    )

    const file = fileOf(await workingTreeDiff(repository), 'image.png')

    expect(file.omitted).toBe('binary')
    expect(file.additions).toBe(0)
  })

  it(`lists ${String(UNTRACKED_DIFF_FILE_LIMIT)} untracked files and counts the rest`, async () => {
    const { repository } = await createRepositoryWithWorktree()
    const folder = path.join(repository, 'node_modules')
    await mkdir(folder)
    const extra = 25
    await Promise.all(
      Array.from({ length: UNTRACKED_DIFF_FILE_LIMIT + extra }, (_, index) =>
        writeFile(path.join(folder, `${String(index).padStart(5, '0')}.js`), `${String(index)}\n`),
      ),
    )

    const result = await workingTreeDiff(repository)

    expect(result.files).toHaveLength(UNTRACKED_DIFF_FILE_LIMIT)
    expect(result.untrackedNotListed).toBe(extra)
    // The header counts every file; the tree lists the first ones and says how many it left out.
    expect((await getGitStatus(repository).then(repositoryStatus)).filesChanged).toBe(
      UNTRACKED_DIFF_FILE_LIMIT + extra,
    )
  })

  it('gives a row to a symlink, an empty file, odd names and a nested repository', async () => {
    const { repository } = await createRepositoryWithWorktree()
    await symlink('seed.txt', path.join(repository, 'link'))
    await writeFile(path.join(repository, 'empty.txt'), '')
    await writeFile(path.join(repository, 'with space.txt'), 'space\n')
    await writeFile(path.join(repository, 'new\nline.txt'), 'newline\n')
    await writeFile(path.join(repository, 'café.txt'), 'accent\n')
    const nested = path.join(repository, 'nested')
    await mkdir(nested)
    await git(nested, ['init', '--initial-branch=main'])
    await writeFile(path.join(nested, 'inner.txt'), 'inner\n')

    const result = await workingTreeDiff(repository)

    expect(result.files.map((file) => file.path)).toEqual([
      'café.txt',
      'empty.txt',
      'link',
      'nested/',
      'new\nline.txt',
      'with space.txt',
    ])
    expect(fileOf(result, 'link').diff).toContain('\nnew file mode 120000\n')
    expect(fileOf(result, 'link').diff).toContain('\n+seed.txt\n')
    expect(fileOf(result, 'empty.txt')).toMatchObject({ additions: 0, deletions: 0 })
    expect(fileOf(result, 'empty.txt').omitted).toBeUndefined()
    expect(fileOf(result, 'with space.txt').diff).toContain('\n+space\n')
    expect(fileOf(result, 'new\nline.txt').diff).toContain('\n+newline\n')
    expect(fileOf(result, 'café.txt').diff).toContain('\n+accent\n')
    expect(fileOf(result, 'nested/').omitted).toBe('nested-repository')
  })

  it('gives a submodule with an untracked file inside one row, not the file', async () => {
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
    await writeFile(path.join(repository, 'library', 'inside.txt'), 'inside\n')

    const result = await workingTreeDiff(repository)

    // Status lists the submodule as changed, so the tree does too.
    const listed = result.files.map((file) => file.path)
    expect(listed).toEqual(['library', 'library-source/'])
    expect(listed).toEqual(
      (await getGitStatus(repository).then(repositoryStatus)).changedFiles
        .map((file) => file.path)
        .sort(),
    )
    expect(fileOf(result, 'library').diff).toContain('-dirty')
  })

  it('lists an untracked file in a repository with no commit yet', async () => {
    const { repository } = await createRepositoryWithWorktree()
    // Inside the fixture repository, so its teardown removes it.
    const unborn = path.join(repository, 'unborn')
    await mkdir(unborn)
    await git(unborn, ['init', '--initial-branch=main'])
    await writeFile(path.join(unborn, 'staged.txt'), 'staged\n')
    await git(unborn, ['add', 'staged.txt'])
    await writeFile(path.join(unborn, 'loose.txt'), 'loose\n')

    const result = await workingTreeDiff(unborn)

    expect(result.files.map((file) => file.path)).toEqual(['loose.txt', 'staged.txt'])
    expect(fileOf(result, 'loose.txt').diff).toContain('+loose')
  })
})
