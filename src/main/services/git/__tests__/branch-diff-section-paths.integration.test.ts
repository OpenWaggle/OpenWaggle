import { chmod, mkdir, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { getGitBranchDiff, getGitDiff } from '../status-service'
import { createRepositoryWithWorktree, git } from './commit.test-harness'

const REAL_GIT_TEST_TIMEOUT_MS = 60_000
const EXECUTABLE_MODE = 0o755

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

type Change = (at: (name: string) => string, repository: string) => Promise<void>

/** Commits `before` on main, then `after` on a feature branch, and reads the Branch diff. */
async function branchRows(before: Change, after: Change) {
  const { repository } = await createRepositoryWithWorktree()
  const at = (name: string) => path.join(repository, name)
  await before(at, repository)
  await git(repository, ['add', '--all'])
  await git(repository, ['commit', '-m', 'Before'])
  await git(repository, ['switch', '--create', 'feature'])
  await after(at, repository)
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
      async (at) => {
        for (const name of names) await writeFile(at(name), 'one\n')
        await writeFile(at('tab\tmove.txt'), 'r\n')
      },
      async (at) => {
        for (const name of names) await writeFile(at(name), 'two\n')
        await rename(at('tab\tmove.txt'), at('tab\tmoved.txt'))
      },
    )

    expect(rows).toEqual([...names.map((name) => [name, 1, 1]), ['tab\tmoved.txt', 0, 0]])
  })

  /*
   * "diff --git a/X b/Y" is ambiguous when X holds " b/". The Branch tab read every path from it,
   * so each row under "a b/c" was named like "c/edit.txt b/a b/c/edit.txt".
   */
  it('names each file under a folder whose name holds " b/"', async () => {
    const rows = await branchRows(
      async (at) => {
        await mkdir(at('a b/c'), { recursive: true })
        await writeFile(at('a b/c/edit.txt'), 'x\n')
        await writeFile(at('a b/c/gone.txt'), 'g\n')
        await writeFile(at('a b/c/move.txt'), 'm1\nm2\nm3\n')
        await writeFile(at('a b/c/mode.sh'), 'echo\n')
        await writeFile(at('a b/c/bin.dat'), Buffer.from([0, 1]))
      },
      async (at, repository) => {
        await writeFile(at('a b/c/edit.txt'), 'y\n')
        await rm(at('a b/c/gone.txt'))
        await rename(at('a b/c/move.txt'), at('a b/c/moved.txt'))
        await writeFile(at('a b/c/bin.dat'), Buffer.from([0, 2]))
        await writeFile(at('a b/c/new.txt'), 'n\n')
        // On disk where Git reads modes, and through the index where it does not (Windows).
        await chmod(at('a b/c/mode.sh'), EXECUTABLE_MODE)
        await git(repository, ['update-index', '--chmod=+x', 'a b/c/mode.sh'])
      },
    )

    expect(rows).toEqual([
      ['a b/c/bin.dat', 0, 0],
      ['a b/c/edit.txt', 1, 1],
      ['a b/c/gone.txt', 0, 1],
      ['a b/c/mode.sh', 0, 0],
      ['a b/c/moved.txt', 0, 0],
      ['a b/c/new.txt', 1, 0],
    ])
  })

  /*
   * The Working tree marks a binary file `binary` (a "Binary" card, +0 -0); the Branch tab gave a
   * binary file changed in place an unmarked row, a diff card without lines.
   */
  it('marks a binary file binary, as the Working tree does', async () => {
    const { repository } = await createRepositoryWithWorktree()
    const at = (name: string) => path.join(repository, name)
    await writeFile(at('plain.dat'), Buffer.from([0, 1]))
    await git(repository, ['add', '--all'])
    await git(repository, ['commit', '-m', 'A binary file'])
    await git(repository, ['switch', '--create', 'feature'])
    await writeFile(at('plain.dat'), Buffer.from([0, 2]))
    await writeFile(at('new.dat'), Buffer.from([0, 3]))
    const rows = (files: readonly (Row & { readonly omitted?: string })[]) =>
      files.map((file) => [file.path, file.additions, file.deletions, file.omitted])
    const tree = await getGitDiff(repository)
    await git(repository, ['add', '--all'])
    await git(repository, ['commit', '-m', 'Change it'])

    const branch = await getGitBranchDiff(repository, 'main')

    if (!tree.ok || !branch.ok) throw new Error('A diff failed')
    expect(rows(branch.files)).toEqual([
      ['new.dat', 0, 0, 'binary'],
      ['plain.dat', 0, 0, 'binary'],
    ])
    expect(rows(branch.files)).toEqual(rows(tree.files))
  })

  // A person's diff.noprefix drops Git's a/ and b/; the Branch tab named an edit "f.txt f.txt".
  it('names each file under diff.noprefix', async () => {
    const rows = await branchRows(
      async (at, repository) => {
        await git(repository, ['config', 'diff.noprefix', 'true'])
        await writeFile(at('edited.txt'), 'one\n')
        await writeFile(at('moved.txt'), 'r\n')
      },
      async (at) => {
        await writeFile(at('edited.txt'), 'two\n')
        await writeFile(at('new.txt'), 'n\n')
        await rename(at('moved.txt'), at('renamed.txt'))
      },
    )

    expect(rows).toEqual([
      ['edited.txt', 1, 1],
      ['new.txt', 1, 0],
      ['renamed.txt', 0, 0],
    ])
  })

  // A content line `-- a/x` is the patch line `--- a/x`, which was skipped as a file line.
  it('counts lines of content that read like a header, as numstat does', async () => {
    const rows = await branchRows(
      async (at) => {
        await writeFile(at('f.txt'), 'keep\n-- a/x\nmid\n')
        await writeFile(at('g.txt'), 'one\n')
      },
      async (at) => {
        await writeFile(at('f.txt'), 'keep\n++ b/x\nmid\n')
        await writeFile(at('g.txt'), 'one\n+++ b/y\n--- a/z\n@@ -1 +1 @@\n')
      },
    )

    expect(rows).toEqual([
      ['f.txt', 1, 1],
      ['g.txt', 3, 0],
    ])
  })

  // Colored, no line started `diff --git `, so the Branch tab had no rows.
  it('names and counts each file under color.diff=always', async () => {
    const rows = await branchRows(
      async (at, repository) => {
        await git(repository, ['config', 'color.diff', 'always'])
        await writeFile(at('edited.txt'), 'one\n')
      },
      async (at) => {
        await writeFile(at('edited.txt'), 'two\n')
        await writeFile(at('new.txt'), 'n\n')
      },
    )

    expect(rows).toEqual([
      ['edited.txt', 1, 1],
      ['new.txt', 1, 0],
    ])
  })

  // For a project opened at a subfolder Git listed only that folder, its paths relative to it.
  it('names each file from the repository root under diff.relative', async () => {
    const { repository } = await createRepositoryWithWorktree()
    const at = (name: string) => path.join(repository, name)
    await mkdir(at('sub'))
    await writeFile(at('top.txt'), 'a\n')
    await writeFile(at('sub/s.txt'), 's\n')
    await git(repository, ['add', '--all'])
    await git(repository, ['commit', '-m', 'Before'])
    await git(repository, ['switch', '--create', 'feature'])
    await writeFile(at('top.txt'), 'A\n')
    await writeFile(at('sub/s.txt'), 'S\n')
    await git(repository, ['commit', '--all', '-m', 'After'])
    await git(repository, ['config', 'diff.relative', 'true'])

    const diff = await getGitBranchDiff(at('sub'), 'main')

    if (!diff.ok) throw new Error(diff.message)
    expect(counted(diff.files)).toEqual([
      ['sub/s.txt', 1, 1],
      ['top.txt', 1, 1],
    ])
  })

  // Git wrote a moved submodule as a log with no `diff --git` line, so it had no row. Its two
  // "Subproject commit" lines are no lines of a file, so it counts none (review round 3, A-P2b).
  it('lists a submodule whose commit moved under diff.submodule=log', async () => {
    const identity = ['-c', 'user.name=OpenWaggle Test', '-c', 'user.email=test@openwaggle.local']
    const rows = await branchRows(
      async (at, repository) => {
        await git(repository, ['config', 'diff.submodule', 'log'])
        await mkdir(at('lib'))
        await git(at('lib'), ['init', '--initial-branch=main'])
        await git(at('lib'), [...identity, 'commit', '--allow-empty', '-m', 'one'])
      },
      async (at) => {
        await git(at('lib'), [...identity, 'commit', '--allow-empty', '-m', 'two'])
      },
    )

    expect(rows).toEqual([['lib', 0, 0]])
  })
})
