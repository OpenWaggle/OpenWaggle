import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { listWorktrees } from '../../../services/git/git-host-operations'
import { isWarmPoolWorktreePath } from '../../../services/git/session-worktree-path'
import {
  activateWarmWorktreePool,
  claimWarmWorktree,
  disposeWarmWorktreePool,
  scheduleWorktreePrewarm,
  warmWorktreePoolSize,
} from '../../../services/git/worktree-warm-pool'
import { sweepOrphanedWarmPool } from '../../../services/git/worktree-warm-pool-cleanup'
import { runGit } from '../run-git'

async function initRepo(repoPath: string) {
  await fs.mkdir(path.join(repoPath, 'src'), { recursive: true })
  await fs.writeFile(path.join(repoPath, 'src/index.ts'), 'export const value = 1\n')
  await runGit(repoPath, ['init', '-b', 'main'])
  await runGit(repoPath, ['config', 'user.email', 'test@openwaggle.dev'])
  await runGit(repoPath, ['config', 'user.name', 'OpenWaggle Test'])
  await runGit(repoPath, ['add', '.'])
  await runGit(repoPath, ['commit', '-m', 'initial'])
}

describe('worktree warm staging pool', () => {
  let root = ''

  beforeEach(() => {
    activateWarmWorktreePool({ sweep: false })
  })

  afterEach(async () => {
    await disposeWarmWorktreePool()
    if (root) {
      await fs.rm(root, { recursive: true, force: true })
      root = ''
    }
  })

  it('pre-warms a detached worktree hidden from listWorktrees and claims it onto a target branch', async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ow-warm-pool-')))
    const repoPath = path.join(root, 'repo')
    const poolRoot = path.join(root, 'managed-worktrees')
    const targetPath = path.join(poolRoot, 'repo', 'claimed-wt')
    await initRepo(repoPath)

    scheduleWorktreePrewarm({ projectPath: repoPath, baseRef: 'main', configuredRoot: poolRoot })
    await expect.poll(() => warmWorktreePoolSize(), { timeout: 10_000 }).toBe(1)

    const listed = await Effect.runPromise(listWorktrees(repoPath))
    expect(listed.worktrees.every((entry) => !isWarmPoolWorktreePath(entry.path))).toBe(true)

    const claimed = await claimWarmWorktree({
      projectPath: repoPath,
      targetPath,
      branch: 'ow/claimed-branch',
      baseRef: 'main',
    })
    expect(claimed?.ok).toBe(true)
    expect(warmWorktreePoolSize()).toBe(0)
    const branch = await runGit(targetPath, ['symbolic-ref', '--short', 'HEAD'])
    expect(branch.stdout.trim()).toBe('ow/claimed-branch')
    expect(await fs.readFile(path.join(targetPath, 'src/index.ts'), 'utf8')).toBe(
      'export const value = 1\n',
    )
  })

  it('awaits in-flight prewarm on claim and cleans up warm pool entry on abort', async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ow-warm-race-')))
    const repoPath = path.join(root, 'repo')
    const poolRoot = path.join(root, 'managed-worktrees')
    const targetPath = path.join(poolRoot, 'repo', 'claimed-inflight')
    await initRepo(repoPath)

    scheduleWorktreePrewarm({ projectPath: repoPath, baseRef: 'main', configuredRoot: poolRoot })
    const claimed = await claimWarmWorktree({
      projectPath: repoPath,
      targetPath,
      branch: 'ow/inflight-claim',
      baseRef: 'main',
    })
    expect(claimed?.ok).toBe(true)
    expect(warmWorktreePoolSize()).toBe(0)

    scheduleWorktreePrewarm({ projectPath: repoPath, baseRef: 'main', configuredRoot: poolRoot })
    await expect.poll(() => warmWorktreePoolSize(), { timeout: 10_000 }).toBe(1)
    const controller = new AbortController()
    controller.abort()
    await expect(
      claimWarmWorktree({
        projectPath: repoPath,
        targetPath: path.join(poolRoot, 'repo', 'aborted-claim'),
        branch: 'ow/aborted-claim',
        baseRef: 'main',
        signal: controller.signal,
      }),
    ).rejects.toThrow()
    expect(warmWorktreePoolSize()).toBe(0)
  })

  it('sweeps only dead-PID and expired legacy entries in .warm-pool', async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ow-warm-sweep-')))
    const warmBucket = path.join(root, '.warm-pool', 'abcd12345678')
    const activeDir = path.join(warmBucket, '99999999-11111111-aaa')
    const livePidDir = path.join(warmBucket, `${String(process.pid)}-22222222-bbb`)
    const deadPidDir = path.join(warmBucket, '99999999-33333333-ccc')
    const recentLegacyDir = path.join(warmBucket, '12345678-ddd')
    const expiredLegacyDir = path.join(warmBucket, '87654321-eee')
    for (const dir of [activeDir, livePidDir, deadPidDir, recentLegacyDir, expiredLegacyDir]) {
      await fs.mkdir(dir, { recursive: true })
    }
    const oldTime = new Date(Date.now() - 10 * 60_000)
    await fs.utimes(expiredLegacyDir, oldTime, oldTime)

    await sweepOrphanedWarmPool((candidate) => candidate === activeDir, root)

    expect((await fs.stat(activeDir)).isDirectory()).toBe(true)
    expect((await fs.stat(livePidDir)).isDirectory()).toBe(true)
    expect((await fs.stat(recentLegacyDir)).isDirectory()).toBe(true)
    await expect(fs.access(deadPidDir)).rejects.toThrow()
    await expect(fs.access(expiredLegacyDir)).rejects.toThrow()
  })
})
