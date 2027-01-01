import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { mutateWorkingTreeItem } from '../working-tree-item-mutations'
import { git } from './commit.test-harness'

const directories: string[] = []

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

async function repositoryWithoutCommits() {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'ow-unborn-'))
  directories.push(directory)
  await git(directory, ['init', '-q'])
  return directory
}

describe('working-tree item mutations before the first commit', () => {
  it('stages and unstages a file when HEAD does not exist yet', async () => {
    const directory = await repositoryWithoutCommits()
    await writeFile(path.join(directory, 'first.txt'), 'hello\n')

    const staged = await mutateWorkingTreeItem(directory, {
      action: 'stage-file',
      filePath: 'first.txt',
    })
    expect(staged.ok).toBe(true)
    expect((await git(directory, ['status', '--porcelain'])).trim()).toBe('A  first.txt')

    const unstaged = await mutateWorkingTreeItem(directory, {
      action: 'unstage-file',
      filePath: 'first.txt',
    })
    expect(unstaged.ok).toBe(true)
    expect((await git(directory, ['status', '--porcelain'])).trim()).toBe('?? first.txt')
  })

  it('reverts a staged new file when HEAD does not exist yet', async () => {
    const directory = await repositoryWithoutCommits()
    await writeFile(path.join(directory, 'first.txt'), 'hello\n')
    await git(directory, ['add', '--', 'first.txt'])

    const result = await mutateWorkingTreeItem(directory, {
      action: 'revert-file',
      filePath: 'first.txt',
    })

    expect(result.ok).toBe(true)
    expect((await git(directory, ['status', '--porcelain'])).trim()).toBe('')
  })
})
