import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  BRANCH,
  commitIn,
  git,
  PUSH_DEFAULTS,
  REAL_GIT_TEST_TIMEOUT_MS,
  repository,
  upstreamOf,
} from './managed-worktree-push.test-harness'

const { createGitWorktree } = await import('../../../adapters/git/worktree')
const { pushCurrentBranch } = await import('../push-service')
const { getLocalVcsStatus } = await import('../vcs-status-service')

describe('pushing a managed worktree branch', () => {
  it(
    'creates the Session branch without tracking its base ref',
    {
      timeout: REAL_GIT_TEST_TIMEOUT_MS,
    },
    async () => {
      /*
       * `git worktree add -b <branch> <path> origin/main` tracks origin/main through
       * branch.autoSetupMerge. The branch then fails push.default=simple (names differ) and
       * targets main under push.default=upstream. Its upstream is set by its first push instead.
       */
      const { work, worktree } = await repository('unset')

      const created = await createGitWorktree(work, {
        path: worktree,
        branch: BRANCH,
        baseRef: 'origin/main',
      })

      expect(created.ok).toBe(true)
      expect(await upstreamOf(work, BRANCH)).toBe('')
    },
  )

  it.each(PUSH_DEFAULTS)(
    'reports and pushes to its own remote branch with push.default=%s',
    { timeout: REAL_GIT_TEST_TIMEOUT_MS },
    async (pushDefault) => {
      const { remote, work, worktree } = await repository(pushDefault)
      await createGitWorktree(work, { path: worktree, branch: BRANCH, baseRef: 'origin/main' })
      await commitIn(worktree)

      const status = await getLocalVcsStatus(worktree)
      expect(status).toMatchObject({
        ok: true,
        status: {
          refName: BRANCH,
          isDefaultRef: false,
          pushTargetRef: BRANCH,
          pushTargetIsDefaultRef: false,
        },
      })

      const pushed = await pushCurrentBranch(worktree)
      expect(pushed).toMatchObject({
        ok: true,
        destination: { remote: 'origin', branch: BRANCH },
      })
      expect(await git(remote, ['log', '--format=%s', '-1', `refs/heads/${BRANCH}`])).toBe(
        'agent work',
      )
      expect(await git(remote, ['log', '--format=%s', '-1', 'refs/heads/main'])).toBe('base')
      expect(await upstreamOf(worktree, BRANCH)).toBe(`origin refs/heads/${BRANCH}`)

      // The second push reuses the upstream the first one set, still never main.
      await writeFile(path.join(worktree, 'c.txt'), 'more\n')
      await git(worktree, ['add', '--all'])
      await git(worktree, ['commit', '-m', 'more work'])
      await expect(pushCurrentBranch(worktree)).resolves.toMatchObject({
        ok: true,
        destination: { remote: 'origin', branch: BRANCH },
      })
      expect(await git(remote, ['log', '--format=%s', '-1', 'refs/heads/main'])).toBe('base')
    },
  )
})

describe('a push target Git cannot reduce to one branch', () => {
  it(
    'keeps the local status and reports the push target as unknown',
    {
      timeout: REAL_GIT_TEST_TIMEOUT_MS,
    },
    async () => {
      const { work, worktree } = await repository('unset')
      await createGitWorktree(work, { path: worktree, branch: BRANCH, baseRef: 'origin/main' })
      await git(worktree, ['config', 'push.default', 'matching'])

      const status = await getLocalVcsStatus(worktree)

      // Unknown counts as the default branch, so the confirmation still fails closed.
      expect(status).toMatchObject({
        ok: true,
        status: { refName: BRANCH, pushTargetRef: null, pushTargetIsDefaultRef: true },
      })
      await expect(pushCurrentBranch(worktree)).resolves.toMatchObject({
        ok: false,
        code: 'push-failed',
        message: 'OpenWaggle cannot safely run push.default=matching as a single-branch action.',
      })
    },
  )
})
