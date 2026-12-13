import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import { DIFF_GIT_MAX_BUFFER } from '../status-constants'
import { getGitDiff } from '../status-service'

const execFileAsync = promisify(execFile)
let repositoryPath: string | null = null

/** Enough padding to push `git diff` output past the diff buffer. */
const PADDING_LINE = 'line of text padding padding padding padding padding\n'
const LINES_OVER_BUFFER = Math.ceil((DIFF_GIT_MAX_BUFFER * 2) / PADDING_LINE.length)

async function git(cwd: string, args: readonly string[]) {
  const { stdout } = await execFileAsync('git', [...args], { cwd })
  return stdout
}

async function createRepository() {
  const repository = await mkdtemp(path.join(tmpdir(), 'openwaggle-diff-failure-'))
  repositoryPath = repository
  await git(repository, ['init', '--initial-branch=main'])
  await git(repository, ['config', 'user.name', 'OpenWaggle Test'])
  await git(repository, ['config', 'user.email', 'openwaggle@example.test'])
  await writeFile(path.join(repository, 'big.txt'), 'seed\n')
  await git(repository, ['add', '--all'])
  await git(repository, ['commit', '-m', 'Initial commit'])
  return repository
}

afterEach(async () => {
  if (repositoryPath) await rm(repositoryPath, { recursive: true, force: true })
  repositoryPath = null
})

describe('getGitDiff failures', () => {
  it('lists a file too large to show without its content instead of failing the diff', async () => {
    /*
     * One large change used to fail the whole working-tree diff with diff-too-large, so the panel
     * showed nothing at all. The diff is read as Git writes it, and a file past the budget is a
     * row without content.
     */
    const repository = await createRepository()
    await writeFile(path.join(repository, 'big.txt'), PADDING_LINE.repeat(LINES_OVER_BUFFER))

    const result = await getGitDiff(repository)

    if (!result.ok) throw new Error('expected the oversized diff to list the file')
    expect(result.files).toMatchObject([{ path: 'big.txt', omitted: 'too-large' }])
  })

  it('still returns changed files for a diff that fits', async () => {
    const repository = await createRepository()
    await writeFile(path.join(repository, 'big.txt'), 'seed\nsecond line\n')

    const result = await getGitDiff(repository)

    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('expected an ordinary diff to succeed')
    expect(result.files.map((file) => file.path)).toEqual(['big.txt'])
  })

  it('reports an unborn-HEAD repository without throwing', async () => {
    const repository = await mkdtemp(path.join(tmpdir(), 'openwaggle-diff-unborn-'))
    repositoryPath = repository
    await git(repository, ['init', '--initial-branch=main'])
    await writeFile(path.join(repository, 'new.txt'), 'content\n')
    await git(repository, ['add', '--all'])

    const result = await getGitDiff(repository)

    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('expected the initial-commit path to succeed')
    expect(result.files.map((file) => file.path)).toEqual(['new.txt'])
  })

  it('lists a too-large staged file of an unborn-HEAD repository without content, never truncated', async () => {
    /*
     * A half-written patch presented as complete is worse than an error: the file is listed with
     * no content rather than with the part of it that fitted.
     */
    const repository = await mkdtemp(path.join(tmpdir(), 'openwaggle-diff-unborn-big-'))
    repositoryPath = repository
    await git(repository, ['init', '--initial-branch=main'])
    await writeFile(path.join(repository, 'big.txt'), PADDING_LINE.repeat(LINES_OVER_BUFFER))
    await git(repository, ['add', '--all'])

    const result = await getGitDiff(repository)

    if (!result.ok) throw new Error('expected the oversized staged diff to list the file')
    expect(result.files).toMatchObject([{ path: 'big.txt', omitted: 'too-large' }])
    expect(result.files[0]?.diff).not.toContain('@@')
  })
})
