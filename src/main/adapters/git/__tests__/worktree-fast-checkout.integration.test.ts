import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { listWorktrees } from '../../../services/git/git-host-operations'
import { isWarmPoolWorktreePath } from '../../../services/git/session-worktree-path'
import {
  activateWarmWorktreePool,
  claimWarmWorktree,
  disposeWarmWorktreePool,
  scheduleWorktreePrewarm,
  warmWorktreePoolSize,
} from '../../../services/git/worktree-warm-pool'
import {
  newWorktreeWorkspacePlan,
  releaseProvisionedCarrySeed,
} from '../../session-lifecycle-new-worktree-plan'
import { runGit } from '../run-git'
import { createGitWorktree } from '../worktree'
import * as worktreeGit from '../worktree-git'

async function initRepo(repoPath: string) {
  await fs.mkdir(path.join(repoPath, 'src'), { recursive: true })
  await fs.mkdir(path.join(repoPath, 'docs'), { recursive: true })
  await fs.writeFile(path.join(repoPath, '.gitignore'), '.env\n')
  await fs.writeFile(path.join(repoPath, 'src/index.ts'), 'export const value = 1\n')
  await fs.writeFile(path.join(repoPath, 'docs/readme.md'), '# hello\n')
  await runGit(repoPath, ['init', '-b', 'main'])
  await runGit(repoPath, ['config', 'user.email', 'test@openwaggle.dev'])
  await runGit(repoPath, ['config', 'user.name', 'OpenWaggle Test'])
  await runGit(repoPath, ['add', '.'])
  await runGit(repoPath, ['commit', '-m', 'initial'])
}

describe('fast worktree checkout and warm staging pool', () => {
  let root = ''

  afterEach(async () => {
    await disposeWarmWorktreePool()
    activateWarmWorktreePool({ sweep: false })
    if (root) {
      await fs.rm(root, { recursive: true, force: true })
      root = ''
    }
  })

  it('identifies internal .warm-pool paths across separators', () => {
    expect(isWarmPoolWorktreePath('/Users/a/.openwaggle/worktrees/.warm-pool/abc/123')).toBe(true)
    expect(isWarmPoolWorktreePath('C:\\Users\\a\\.openwaggle\\worktrees\\.warm-pool\\abc\\1')).toBe(
      true,
    )
    expect(isWarmPoolWorktreePath('/Users/a/.openwaggle/worktrees/repo/my-branch-1234')).toBe(false)
  })

  it('creates a clean worktree with fastCheckout without copying ignored or dirty files', async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ow-fast-checkout-')))
    const repoPath = path.join(root, 'repo')
    const targetPath = path.join(root, 'wt-fast')
    await initRepo(repoPath)

    // Add an ignored secret file and a dirty tracked file in `src/` while `docs/` stays clean.
    await fs.writeFile(path.join(repoPath, '.env'), 'SECRET=1\n')
    await fs.writeFile(path.join(repoPath, 'src/index.ts'), 'export const value = 999\n')

    const gitSpy = vi.spyOn(worktreeGit, 'runWorktreeGit')
    const progressValues: number[] = []
    const result = await createGitWorktree(
      repoPath,
      { path: targetPath, branch: 'ow/fast-branch', baseRef: 'main' },
      {
        fastCheckout: true,
        onCheckoutProgress: (pct) => progressValues.push(pct),
      },
    )

    expect(result.ok).toBe(true)
    if (process.platform === 'darwin') {
      const gitCommands = gitSpy.mock.calls.map((call) => call[1])
      expect(gitCommands).toContainEqual(['read-tree', 'HEAD'])
      expect(gitCommands).not.toContainEqual(['reset', '--hard', 'HEAD'])
    }
    gitSpy.mockRestore()
    expect(await fs.readFile(path.join(targetPath, 'src/index.ts'), 'utf8')).toBe(
      'export const value = 1\n',
    )
    expect(await fs.readFile(path.join(targetPath, 'docs/readme.md'), 'utf8')).toBe('# hello\n')
    await expect(fs.access(path.join(targetPath, '.env'))).rejects.toThrow()
    const status = await runGit(targetPath, ['status', '--porcelain=v1'])
    expect(status.stdout.trim()).toBe('')
    expect(progressValues.at(-1)).toBe(100)
  })

  it('pre-warms a detached worktree hidden from listWorktrees and claims it onto a target branch', async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ow-warm-pool-')))
    const repoPath = path.join(root, 'repo')
    const poolRoot = path.join(root, 'managed-worktrees')
    const targetPath = path.join(poolRoot, 'repo', 'claimed-wt')
    await initRepo(repoPath)

    scheduleWorktreePrewarm({ projectPath: repoPath, baseRef: 'main', configuredRoot: poolRoot })
    await expect.poll(() => warmWorktreePoolSize(), { timeout: 10_000 }).toBe(1)

    // User-facing worktree listing must never expose internal .warm-pool staging entries.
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

  it('captures a pending handoff seed pinned to HEAD when carryUncommittedChanges is set and releases it cleanly', async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ow-carry-seed-')))
    const repoPath = path.join(root, 'repo')
    await initRepo(repoPath)
    await fs.writeFile(path.join(repoPath, 'src/index.ts'), 'export const value = 42\n')
    const headSha = (await runGit(repoPath, ['rev-parse', 'HEAD'])).stdout.trim()

    const plan = await Effect.runPromise(
      newWorktreeWorkspacePlan(
        fromPartial({ operation: 'create', projectPath: repoPath }),
        {
          mode: 'new-worktree',
          baseRef: 'origin/main',
          startFromOrigin: true,
          carryUncommittedChanges: true,
        },
        repoPath,
        'ws-carry-1',
        { defaultStartFromOrigin: true, configuredWorktreesRoot: path.join(root, 'wt-root') },
      ),
    )

    expect(plan.mode).toBe('provisioned')
    if (plan.mode !== 'provisioned' || plan.workspace.kind !== 'managed-worktree') return
    expect(plan.workspace.worktreeBaseRef).toBe(headSha)
    expect(plan.workspace.worktreeStartFromOrigin).toBe(false)
    expect(plan.workspace.handoffSeedState).toBe('pending')
    expect(plan.workspace.handoffSeedBaseRef).toBe(headSha)
    expect(plan.workspace.handoffSeedRef).toBeTruthy()

    const refBefore = await runGit(repoPath, [
      'show-ref',
      '--verify',
      plan.workspace.handoffSeedRef ?? '',
    ])
    expect(refBefore.code).toBe(0)

    await Effect.runPromise(releaseProvisionedCarrySeed(plan))
    const refAfter = await runGit(repoPath, [
      'show-ref',
      '--verify',
      plan.workspace.handoffSeedRef ?? '',
    ])
    expect(refAfter.code).not.toBe(0)
  })

  it('falls back cleanly on subfolder projects without leaking subfolder files or secrets to worktree root', async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ow-fast-subfolder-')))
    const repoPath = path.join(root, 'repo')
    const subPath = path.join(repoPath, 'packages/app')
    const targetPath = path.join(root, 'wt-subfolder')
    await initRepo(repoPath)
    await fs.mkdir(subPath, { recursive: true })
    await fs.writeFile(path.join(subPath, 'app.ts'), 'export const app = 1\n')
    await runGit(repoPath, ['add', '.'])
    await runGit(repoPath, ['commit', '-m', 'add subfolder'])
    await fs.writeFile(path.join(subPath, '.env'), 'SUB_SECRET=1\n')
    await fs.writeFile(path.join(subPath, 'app.ts'), 'export const app = 2\n')

    const result = await createGitWorktree(
      subPath,
      { path: targetPath, branch: 'ow/sub-branch', baseRef: 'main' },
      { fastCheckout: true },
    )
    expect(result.ok).toBe(true)
    await expect(fs.access(path.join(targetPath, 'app.ts'))).rejects.toThrow()
    await expect(fs.access(path.join(targetPath, '.env'))).rejects.toThrow()
    expect(await fs.readFile(path.join(targetPath, 'packages/app/app.ts'), 'utf8')).toBe(
      'export const app = 1\n',
    )
  })

  it('materializes newly added top-level entries when baseRef adds files not in HEAD', async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ow-fast-added-top-')))
    const repoPath = path.join(root, 'repo')
    const targetPath = path.join(root, 'wt-added-top')
    await initRepo(repoPath)
    await runGit(repoPath, ['checkout', '-b', 'feature/extra'])
    await fs.writeFile(path.join(repoPath, 'brand-new.txt'), 'from feature\n')
    await runGit(repoPath, ['add', 'brand-new.txt'])
    await runGit(repoPath, ['commit', '-m', 'add top-level file'])
    await runGit(repoPath, ['checkout', 'main'])

    const result = await createGitWorktree(
      repoPath,
      { path: targetPath, branch: 'ow/from-feature', baseRef: 'feature/extra' },
      { fastCheckout: true },
    )
    expect(result.ok).toBe(true)
    expect(await fs.readFile(path.join(targetPath, 'brand-new.txt'), 'utf8')).toBe('from feature\n')
  })

  it('awaits in-flight prewarm on claim and cleans up warm pool entry on abort', async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ow-warm-race-')))
    const repoPath = path.join(root, 'repo')
    const poolRoot = path.join(root, 'managed-worktrees')
    const targetPath = path.join(poolRoot, 'repo', 'claimed-inflight')
    await initRepo(repoPath)

    // Claim immediately after scheduling so claim awaits the in-flight prewarm.
    scheduleWorktreePrewarm({ projectPath: repoPath, baseRef: 'main', configuredRoot: poolRoot })
    const claimed = await claimWarmWorktree({
      projectPath: repoPath,
      targetPath,
      branch: 'ow/inflight-claim',
      baseRef: 'main',
    })
    expect(claimed?.ok).toBe(true)
    expect(warmWorktreePoolSize()).toBe(0)

    // Pre-warm again and abort claim immediately: entry must be cleaned up with no leak.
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

  it('skips fast APFS checkout when targetCommit introduces .gitattributes filters', async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ow-fast-attrs-')))
    const repoPath = path.join(root, 'repo')
    const targetPath = path.join(root, 'wt-attrs')
    await initRepo(repoPath)
    await runGit(repoPath, ['checkout', '-b', 'feature/attrs'])
    await fs.writeFile(path.join(repoPath, '.gitattributes'), '*.bin filter=custom\n')
    await runGit(repoPath, ['add', '.gitattributes'])
    await runGit(repoPath, ['commit', '-m', 'add gitattributes filter'])
    await runGit(repoPath, ['checkout', 'main'])

    const gitSpy = vi.spyOn(worktreeGit, 'runWorktreeGit')
    const result = await createGitWorktree(
      repoPath,
      { path: targetPath, branch: 'ow/from-attrs', baseRef: 'feature/attrs' },
      { fastCheckout: true },
    )
    expect(result.ok).toBe(true)
    expect(gitSpy.mock.calls.map((call) => call[1])).not.toContainEqual(['read-tree', 'HEAD'])
    gitSpy.mockRestore()
  })
})
