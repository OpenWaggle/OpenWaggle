import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runGit } from '../run-git'
import { createGitWorktree } from '../worktree'
import { unlockAbortedBirthWorktree } from '../worktree-session-lock'

async function git(cwd: string, args: string[]) {
  const result = await runGit(cwd, args)
  if (result.code !== 0) {
    throw new Error(`git ${args.join(' ')} failed (${String(result.code)}): ${result.stderr}`)
  }
  return result.stdout.trim()
}

describe('aborted worktree birth lock recovery (real Git)', () => {
  let root = ''
  let repo = ''

  beforeEach(async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-wt-abort-')))
    repo = path.join(root, 'repo')
    await fs.mkdir(repo, { recursive: true })
    await git(repo, ['init', '-b', 'main'])
    await git(repo, ['config', 'user.name', 'Test'])
    await git(repo, ['config', 'user.email', 'test@example.com'])
    await fs.writeFile(path.join(repo, 'README.md'), 'hello\n')
    await git(repo, ['add', '.'])
    await git(repo, ['commit', '-m', 'init'])
  })

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })

  it('unlocks a leftover Git initializing lock so retry at the same path succeeds', async () => {
    const wtPath = path.join(root, 'wt-retry')
    // Simulate a worktree that Git locked as "initializing" and left with a deleted folder.
    await git(repo, ['worktree', 'add', '-b', 'feat/aborted', wtPath, 'main'])
    await git(repo, ['worktree', 'lock', '--reason', 'initializing', wtPath])
    await fs.rm(wtPath, { recursive: true, force: true })

    // Direct unlock helper unlocks Git's "initializing" lock.
    await expect(unlockAbortedBirthWorktree(repo, wtPath)).resolves.toBe(true)

    // Re-lock as initializing with missing folder and verify createGitWorktree recovers lazily.
    await git(repo, ['worktree', 'lock', '--reason', 'initializing', wtPath])
    const retried = await createGitWorktree(repo, {
      path: wtPath,
      branch: 'feat/aborted',
      baseRef: 'main',
    })
    expect(retried).toEqual({
      ok: true,
      message: 'Created worktree on feat/aborted.',
      path: wtPath,
    })
  })

  it('never unlocks a person-owned lock during aborted birth cleanup', async () => {
    const wtPath = path.join(root, 'wt-person-locked')
    await git(repo, ['worktree', 'add', '-b', 'feat/manual', wtPath, 'main'])
    await git(repo, ['worktree', 'lock', '--reason', 'manual backup in progress', wtPath])

    await expect(unlockAbortedBirthWorktree(repo, wtPath)).resolves.toBe(false)
  })

  it('streams real Git checkout progress percentages with --no-quiet and GIT_PROGRESS_DELAY=0', async () => {
    for (let i = 0; i < 40; i += 1) {
      await fs.writeFile(path.join(repo, `file-${String(i)}.txt`), `content-${String(i)}\n`)
    }
    await git(repo, ['add', '.'])
    await git(repo, ['commit', '-m', 'add files'])

    const wtPath = path.join(root, 'wt-progress')
    const percentages: number[] = []
    const created = await createGitWorktree(
      repo,
      { path: wtPath, branch: 'feat/progress', baseRef: 'main' },
      { onCheckoutProgress: (pct) => percentages.push(pct) },
    )

    expect(created).toEqual({
      ok: true,
      message: 'Created worktree on feat/progress.',
      path: wtPath,
    })
    expect(percentages.length).toBeGreaterThan(0)
    expect(percentages.at(-1)).toBe(100)
  })
})
