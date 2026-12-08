import { appendFile, chmod, readFile, realpath, writeFile } from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { unusedGitSessionStore } from '../../../application/__tests__/git-host-test-services'
import { createRepositoryWithWorktree, git } from './commit.test-harness'

const { commitGitOperation } = await import('../../../application/host-ui-git-session-operations')
const { removeGitWorktree } = await import('../../../adapters/git/worktree')
const { readRevertAllCandidate, revertAllConfirmed } = await import('../working-tree-revert')
const { planDefaultBranchAction } = await import('../stacked-action-default-branch-gate')
const { runConfirmedStackedGitAction } = await import('../stacked-action-run')

/** Each case runs real Git and a hook that sleeps, which the parallel integration tier slows. */
const REAL_GIT_TEST_TIMEOUT_MS = 60_000

/** A pre-commit hook that logs its start and end around a pause, so a race would show. */
async function installSlowPreCommitHook(repository: string, log: string) {
  const hook = path.join(repository, '.git', 'hooks', 'pre-commit')
  await writeFile(
    hook,
    `#!/bin/sh\necho commit-start >> "${log}"\nsleep 1\necho commit-end >> "${log}"\n`,
  )
  await chmod(hook, 0o755)
}

/*
 * Before revision 35 a commit ran in the desktop app and a worktree removal in the Session Host,
 * each with its own copy of the mutation lock, so they did not wait for each other. Both run in
 * the Host now and take the one lock of the repository (ADR 0079).
 */
describe('Git mutations in the Session Host', () => {
  it(
    'serializes a commit and a worktree removal on one repository',
    { timeout: REAL_GIT_TEST_TIMEOUT_MS },
    async () => {
      const { repository, worktree } = await createRepositoryWithWorktree()
      // Inside the Git directory, so the repository's teardown removes it.
      const log = path.join(repository, '.git', 'order.log')
      await installSlowPreCommitHook(repository, log)
      await writeFile(path.join(repository, 'seed.txt'), 'changed\n')

      const commit = Effect.runPromise(
        Effect.provide(
          commitGitOperation(repository, {
            message: 'Change the seed',
            amend: false,
            paths: ['seed.txt'],
          }),
          unusedGitSessionStore(),
        ),
      )
      // Start the removal once the commit holds the lock and its hook runs.
      await expect
        .poll(async () => readFile(log, 'utf8').catch(() => ''), { timeout: 10_000 })
        .toContain('commit-start')
      const removal = removeGitWorktree(repository, { path: worktree }).then(async (result) => {
        await appendFile(log, 'removal-done\n')
        return result
      })

      await expect(commit).resolves.toMatchObject({ ok: true })
      await expect(removal).resolves.toMatchObject({ ok: true })
      expect((await readFile(log, 'utf8')).trim().split('\n')).toEqual([
        'commit-start',
        'commit-end',
        'removal-done',
      ])
    },
  )

  it(
    'refuses a revert when a changed file changed again after the person confirmed',
    { timeout: REAL_GIT_TEST_TIMEOUT_MS },
    async () => {
      const { repository } = await createRepositoryWithWorktree()
      const seed = path.join(repository, 'seed.txt')
      await writeFile(seed, 'first edit\n')
      const candidate = await readRevertAllCandidate(repository)
      // Already modified, so `git status` reads the same; only the file's contents moved on.
      await writeFile(seed, 'second, longer edit\n')

      const result = await Effect.runPromise(revertAllConfirmed(repository, candidate.fingerprint))

      expect(result).toMatchObject({ ok: false, code: 'changed' })
      expect(await readFile(seed, 'utf8')).toBe('second, longer edit\n')
    },
  )

  it(
    'reverts when the tree is what the person confirmed',
    { timeout: REAL_GIT_TEST_TIMEOUT_MS },
    async () => {
      // The root as Git reports it, so the opened folder is the root.
      const repository = await realpath((await createRepositoryWithWorktree()).repository)
      const seed = path.join(repository, 'seed.txt')
      await writeFile(seed, 'edit\n')
      await writeFile(path.join(repository, 'untracked.txt'), 'new\n')
      const candidate = await readRevertAllCandidate(repository)

      const result = await Effect.runPromise(revertAllConfirmed(repository, candidate.fingerprint))

      expect(candidate).toMatchObject({ fingerprint: expect.any(String), wholeRepository: false })
      expect(result).toMatchObject({ ok: true })
      expect(await readFile(seed, 'utf8')).toBe('seed\n')
      expect(await git(repository, ['status', '--porcelain'])).toBe('')
    },
  )

  it(
    'runs nothing when the branch changed after the person confirmed a stacked action',
    { timeout: REAL_GIT_TEST_TIMEOUT_MS },
    async () => {
      const { worktree } = await createRepositoryWithWorktree()
      await writeFile(path.join(worktree, 'seed.txt'), 'changed\n')
      const options = {
        action: 'commit' as const,
        commitMessage: 'Change the seed',
        paths: ['seed.txt'],
      }
      const plan = await Effect.runPromise(planDefaultBranchAction(worktree, options))
      if (!plan.ok) throw new Error(`planning failed: ${plan.result.message}`)
      const headBefore = await git(worktree, ['rev-parse', 'HEAD'])
      await git(worktree, ['switch', '-c', 'ow/another-branch'])

      const outcome = await Effect.runPromise(
        runConfirmedStackedGitAction({
          projectPath: worktree,
          options,
          confirmedTargetIdentity: plan.targetIdentity,
          operationId: 'branch-changed-op',
          onProgress: () => undefined,
        }),
      )

      expect(outcome).toEqual({ kind: 'target-changed' })
      expect(await git(worktree, ['rev-parse', 'HEAD'])).toBe(headBefore)
      expect(await git(worktree, ['status', '--porcelain'])).toBe(' M seed.txt\n')
    },
  )

  it(
    'refuses a confirmed revert that has no fingerprint to check, and reverts nothing',
    { timeout: REAL_GIT_TEST_TIMEOUT_MS },
    async () => {
      const repository = await realpath((await createRepositoryWithWorktree()).repository)
      const seed = path.join(repository, 'seed.txt')
      await writeFile(seed, 'edit\n')

      const result = await Effect.runPromise(revertAllConfirmed(repository, null))

      expect(result).toMatchObject({
        ok: false,
        code: 'unknown',
        message: expect.stringContaining('could not read the working tree'),
      })
      expect(await readFile(seed, 'utf8')).toBe('edit\n')
    },
  )

  it(
    'refuses a confirmed revert when Git can no longer read the tree',
    { timeout: REAL_GIT_TEST_TIMEOUT_MS },
    async () => {
      const repository = await realpath((await createRepositoryWithWorktree()).repository)
      await writeFile(path.join(repository, 'seed.txt'), 'edit\n')
      const candidate = await readRevertAllCandidate(repository)
      // A broken index makes every status read fail.
      await writeFile(path.join(repository, '.git', 'index'), 'not an index')

      const result = await Effect.runPromise(revertAllConfirmed(repository, candidate.fingerprint))

      expect(candidate.fingerprint).toEqual(expect.any(String))
      expect(result).toMatchObject({ ok: false, code: 'unknown' })
      expect(await readFile(path.join(repository, 'seed.txt'), 'utf8')).toBe('edit\n')
    },
  )
})
