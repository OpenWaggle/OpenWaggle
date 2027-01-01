import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { mutateWorkingTreeItem } from '../working-tree-item-mutations'
import { createRepositoryWithWorktree, git } from './commit.test-harness'

async function exists(filePath: string) {
  try {
    await access(filePath)
    return true
  } catch {
    return false
  }
}

async function commitFiles(worktree: string, files: Readonly<Record<string, string>>) {
  for (const [name, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(worktree, name)), { recursive: true })
    await writeFile(path.join(worktree, name), content)
  }
  await git(worktree, ['add', '--', ...Object.keys(files)])
  await git(worktree, ['commit', '-m', 'add files'])
}

describe('working-tree item mutations treat paths literally', () => {
  it('stages only the file whose name contains glob characters', async () => {
    const { worktree } = await createRepositoryWithWorktree()
    await commitFiles(worktree, { 'filea.txt': 'a\n', 'file[ab].txt': 'bracket\n' })
    await writeFile(path.join(worktree, 'filea.txt'), 'a edited\n')
    await writeFile(path.join(worktree, 'file[ab].txt'), 'bracket edited\n')

    const staged = await mutateWorkingTreeItem(worktree, {
      action: 'stage-file',
      filePath: 'file[ab].txt',
    })
    expect(staged.ok).toBe(true)
    expect((await git(worktree, ['diff', '--cached', '--name-only'])).trim()).toBe('file[ab].txt')

    const unstaged = await mutateWorkingTreeItem(worktree, {
      action: 'unstage-file',
      filePath: 'file[ab].txt',
    })
    expect(unstaged.ok).toBe(true)
    expect((await git(worktree, ['diff', '--cached', '--name-only'])).trim()).toBe('')
  })

  it('reverts only the bracketed tracked file and leaves its glob match alone', async () => {
    const { worktree } = await createRepositoryWithWorktree()
    await commitFiles(worktree, { 'filea.txt': 'a\n', 'file[ab].txt': 'bracket\n' })
    await writeFile(path.join(worktree, 'filea.txt'), 'a edited\n')
    await writeFile(path.join(worktree, 'file[ab].txt'), 'bracket edited\n')

    const reverted = await mutateWorkingTreeItem(worktree, {
      action: 'revert-file',
      filePath: 'file[ab].txt',
    })
    expect(reverted.ok).toBe(true)
    expect((await git(worktree, ['status', '--porcelain'])).trim()).toBe('M filea.txt')
  })

  it('never expands a wildcard path into a repository-wide delete', async () => {
    const { worktree } = await createRepositoryWithWorktree()
    await writeFile(path.join(worktree, 'keep.txt'), 'untracked\n')

    for (const filePath of ['*', ':(glob)**', 'kee?.txt']) {
      const result = await mutateWorkingTreeItem(worktree, { action: 'revert-file', filePath })
      expect(result.ok).toBe(false)
    }

    expect(await exists(path.join(worktree, 'keep.txt'))).toBe(true)
    expect(await exists(path.join(worktree, 'seed.txt'))).toBe(true)
  })

  it('refuses to revert an untracked directory and keeps its contents', async () => {
    const { worktree } = await createRepositoryWithWorktree()
    await mkdir(path.join(worktree, 'scratch'), { recursive: true })
    await writeFile(path.join(worktree, 'scratch', 'one.txt'), '1\n')
    await writeFile(path.join(worktree, 'scratch', 'two.txt'), '2\n')

    const result = await mutateWorkingTreeItem(worktree, {
      action: 'revert-file',
      filePath: 'scratch',
    })

    expect(result.ok).toBe(false)
    expect(await exists(path.join(worktree, 'scratch', 'one.txt'))).toBe(true)
    expect(await exists(path.join(worktree, 'scratch', 'two.txt'))).toBe(true)
  })

  it('still reverts an untracked file with glob characters without touching its siblings', async () => {
    const { worktree } = await createRepositoryWithWorktree()
    await writeFile(path.join(worktree, 'page[id].tsx'), 'new\n')
    await writeFile(path.join(worktree, 'pagei.tsx'), 'sibling\n')

    const result = await mutateWorkingTreeItem(worktree, {
      action: 'revert-file',
      filePath: 'page[id].tsx',
    })

    expect(result.ok).toBe(true)
    expect(await exists(path.join(worktree, 'page[id].tsx'))).toBe(false)
    expect(await exists(path.join(worktree, 'pagei.tsx'))).toBe(true)
  })
})

describe('working-tree item mutations keep what Git cannot restore', () => {
  it('reverting a staged rename restores the source and removes the destination', async () => {
    const { worktree } = await createRepositoryWithWorktree()
    await commitFiles(worktree, { 'ren.txt': 'original\n' })
    await git(worktree, ['mv', 'ren.txt', 'renamed.txt'])
    await writeFile(path.join(worktree, 'renamed.txt'), 'original\nedited\n')

    const result = await mutateWorkingTreeItem(worktree, {
      action: 'revert-file',
      filePath: 'renamed.txt',
    })

    expect(result.ok).toBe(true)
    expect((await git(worktree, ['status', '--porcelain'])).trim()).toBe('')
    expect(await readFile(path.join(worktree, 'ren.txt'), 'utf8')).toBe('original\n')
    expect(await exists(path.join(worktree, 'renamed.txt'))).toBe(false)
  })

  it('refuses to revert a rename while a new file sits at the old name', async () => {
    const { worktree } = await createRepositoryWithWorktree()
    await commitFiles(worktree, { 'ren.txt': 'original\n' })
    await git(worktree, ['mv', 'ren.txt', 'renamed.txt'])
    await writeFile(path.join(worktree, 'ren.txt'), 'brand new file\n')

    const result = await mutateWorkingTreeItem(worktree, {
      action: 'revert-file',
      filePath: 'renamed.txt',
    })

    expect(result.ok).toBe(false)
    expect(await readFile(path.join(worktree, 'ren.txt'), 'utf8')).toBe('brand new file\n')
    expect(await exists(path.join(worktree, 'renamed.txt'))).toBe(true)
  })

  it('refuses to revert a tracked file whose place holds a folder with untracked files', async () => {
    const { worktree } = await createRepositoryWithWorktree()
    await commitFiles(worktree, { f: 'blob\n' })
    await rm(path.join(worktree, 'f'))
    await mkdir(path.join(worktree, 'f'))
    await writeFile(path.join(worktree, 'f', 'notes.txt'), 'mine\n')

    const result = await mutateWorkingTreeItem(worktree, { action: 'revert-file', filePath: 'f' })

    expect(result.ok).toBe(false)
    expect(await readFile(path.join(worktree, 'f', 'notes.txt'), 'utf8')).toBe('mine\n')
  })

  it('reverting a staged hunk of a partly staged file leaves neither side holding it', async () => {
    const { worktree } = await createRepositoryWithWorktree()
    const base = Array.from({ length: 12 }, (_, index) => `line-${String(index + 1)}`)
    await commitFiles(worktree, { 'multi.txt': `${base.join('\n')}\n` })
    const edited = [...base]
    edited[0] = 'line-1-edited'
    await writeFile(path.join(worktree, 'multi.txt'), `${edited.join('\n')}\n`)
    await git(worktree, ['add', 'multi.txt'])
    edited[9] = 'line-10-edited'
    await writeFile(path.join(worktree, 'multi.txt'), `${edited.join('\n')}\n`)

    const result = await mutateWorkingTreeItem(worktree, {
      action: 'revert-hunk',
      filePath: 'multi.txt',
      patch: [
        'diff --git a/multi.txt b/multi.txt',
        '--- a/multi.txt',
        '+++ b/multi.txt',
        '@@ -1,1 +1,1 @@',
        '-line-1',
        '+line-1-edited',
        '',
      ].join('\n'),
    })

    expect(result.ok).toBe(true)
    expect(await git(worktree, ['diff', '--cached', '--', 'multi.txt'])).toBe('')
    const content = await readFile(path.join(worktree, 'multi.txt'), 'utf8')
    expect(content).toContain('line-1\n')
    expect(content).toContain('line-10-edited')
  })

  it('refuses to revert a tracked file whose place holds a folder with staged files', async () => {
    const { worktree } = await createRepositoryWithWorktree()
    await commitFiles(worktree, { f: 'blob\n' })
    await rm(path.join(worktree, 'f'))
    await mkdir(path.join(worktree, 'f'))
    await writeFile(path.join(worktree, 'f', 'bar.txt'), 'staged\n')
    await git(worktree, ['add', '--', 'f/bar.txt'])
    await writeFile(path.join(worktree, 'f', 'bar.txt'), 'staged\nplus an edit\n')

    const result = await mutateWorkingTreeItem(worktree, { action: 'revert-file', filePath: 'f' })

    expect(result.ok).toBe(false)
    expect(await readFile(path.join(worktree, 'f', 'bar.txt'), 'utf8')).toBe(
      'staged\nplus an edit\n',
    )
  })

  it('reverting a section that holds a staged and an unstaged line side by side leaves nothing staged', async () => {
    const { worktree } = await createRepositoryWithWorktree()
    const base = Array.from({ length: 12 }, (_, index) => `l${String(index + 1)}`)
    await commitFiles(worktree, { 'adjacent.txt': `${base.join('\n')}\n` })
    const edited = [...base]
    edited[4] = 'l5-staged'
    await writeFile(path.join(worktree, 'adjacent.txt'), `${edited.join('\n')}\n`)
    await git(worktree, ['add', 'adjacent.txt'])
    edited[5] = 'l6-unstaged'
    await writeFile(path.join(worktree, 'adjacent.txt'), `${edited.join('\n')}\n`)

    const result = await mutateWorkingTreeItem(worktree, {
      action: 'revert-hunk',
      filePath: 'adjacent.txt',
      patch: [
        'diff --git a/adjacent.txt b/adjacent.txt',
        '--- a/adjacent.txt',
        '+++ b/adjacent.txt',
        '@@ -5,2 +5,2 @@',
        '-l5',
        '-l6',
        '+l5-staged',
        '+l6-unstaged',
        '',
      ].join('\n'),
    })

    expect(result.ok).toBe(true)
    expect(await git(worktree, ['diff', '--cached', '--', 'adjacent.txt'])).toBe('')
    expect(await readFile(path.join(worktree, 'adjacent.txt'), 'utf8')).toBe(`${base.join('\n')}\n`)
  })

  it('reverting an unstaged section keeps another section of the file staged', async () => {
    const { worktree } = await createRepositoryWithWorktree()
    const base = Array.from({ length: 30 }, (_, index) => `l${String(index + 1)}`)
    await commitFiles(worktree, { 'apart.txt': `${base.join('\n')}\n` })
    const edited = [...base]
    edited[2] = 'l3-staged'
    await writeFile(path.join(worktree, 'apart.txt'), `${edited.join('\n')}\n`)
    await git(worktree, ['add', 'apart.txt'])
    edited[24] = 'l25-unstaged'
    await writeFile(path.join(worktree, 'apart.txt'), `${edited.join('\n')}\n`)

    const result = await mutateWorkingTreeItem(worktree, {
      action: 'revert-hunk',
      filePath: 'apart.txt',
      patch: [
        'diff --git a/apart.txt b/apart.txt',
        '--- a/apart.txt',
        '+++ b/apart.txt',
        '@@ -25,1 +25,1 @@',
        '-l25',
        '+l25-unstaged',
        '',
      ].join('\n'),
    })

    expect(result.ok).toBe(true)
    expect((await git(worktree, ['status', '--porcelain'])).trim()).toBe('M  apart.txt')
    expect(await git(worktree, ['diff', '--cached', '--', 'apart.txt'])).toContain('+l3-staged')
  })
})
