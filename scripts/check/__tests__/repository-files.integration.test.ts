import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { listChangedFiles } from '../repository-files'

const directory = mkdtempSync(path.join(tmpdir(), 'changed-files-'))

function git(...args: string[]) {
  return execFileSync(
    'git',
    ['-c', 'user.name=Tests', '-c', 'user.email=tests@openwaggle.ai', ...args],
    { cwd: directory, encoding: 'utf8' },
  ).trim()
}

function write(file: string, text: string) {
  mkdirSync(path.dirname(path.join(directory, file)), { recursive: true })
  writeFileSync(path.join(directory, file), text)
}

afterAll(() => {
  rmSync(directory, { recursive: true, force: true })
})

describe('the files a branch changed since its merge base', () => {
  git('init', '-q', '-b', 'main')
  for (const file of ['kept.ts', 'committed.ts', 'staged.ts', 'unstaged.ts', 'deleted.yml']) {
    write(file, 'base\n')
  }
  git('add', '.')
  git('commit', '-q', '-m', 'base')
  git('checkout', '-q', '-b', 'feature')
  write('committed.ts', 'committed\n')
  git('commit', '-q', '-am', 'feature')
  // Committed, staged, unstaged, untracked and deleted: the pre-push run sees the working tree.
  write('staged.ts', 'staged\n')
  git('add', 'staged.ts')
  write('unstaged.ts', 'unstaged\n')
  write('new/untracked.ts', 'untracked\n')
  rmSync(path.join(directory, 'deleted.yml'))

  it('lists every change but deletions', async () => {
    expect(await listChangedFiles('main', directory)).toEqual([
      'committed.ts',
      'new/untracked.ts',
      'staged.ts',
      'unstaged.ts',
    ])
  })

  it('lists deletions too when asked', async () => {
    expect(await listChangedFiles('main', directory, { includeDeleted: true })).toEqual([
      'committed.ts',
      'deleted.yml',
      'new/untracked.ts',
      'staged.ts',
      'unstaged.ts',
    ])
  })

  it('fails when the base does not exist, so the caller can run the whole tier', async () => {
    await expect(listChangedFiles('origin/main', directory)).rejects.toThrow()
  })
})
