import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import {
  BRANCH,
  git,
  legacyWorktree,
  REAL_GIT_TEST_TIMEOUT_MS,
  upstreamOf,
} from './managed-worktree-push.test-harness'

const { planDefaultBranchAction, revalidateGitTarget } =
  await import('../stacked-action-default-branch-gate')
const { pushCurrentBranch } = await import('../push-service')
const { getLocalVcsStatus } = await import('../vcs-status-service')

describe('a branch created by an older build that tracks origin/main', () => {
  it.each(['unset', 'simple'] as const)(
    'keeps the Summary status and publishes the branch under its own name with push.default=%s',
    { timeout: REAL_GIT_TEST_TIMEOUT_MS },
    async (pushDefault) => {
      /*
       * Git itself refuses this push under simple ("the upstream branch of your current branch
       * does not match the name of your current branch"), and that refusal failed the whole
       * Summary Git row. The safe resolution is Git's own "push to the branch of the same name":
       * it publishes origin/<branch> and moves the upstream there, and never writes main.
       */
      const { remote, worktree } = await legacyWorktree(pushDefault)

      const status = await getLocalVcsStatus(worktree)
      expect(status).toMatchObject({
        ok: true,
        status: { refName: BRANCH, pushTargetRef: BRANCH, pushTargetIsDefaultRef: false },
      })

      const pushed = await pushCurrentBranch(worktree)
      expect(pushed).toMatchObject({ ok: true, destination: { remote: 'origin', branch: BRANCH } })
      expect(pushed.message).toBe(`Pushed and set upstream to origin/${BRANCH}.`)
      expect(await git(remote, ['log', '--format=%s', '-1', `refs/heads/${BRANCH}`])).toBe(
        'agent work',
      )
      expect(await git(remote, ['log', '--format=%s', '-1', 'refs/heads/main'])).toBe('base')
      expect(await upstreamOf(worktree, BRANCH)).toBe(`origin refs/heads/${BRANCH}`)
    },
  )

  it(
    'pushes to its own name with push.default=current and leaves the configured upstream',
    {
      timeout: REAL_GIT_TEST_TIMEOUT_MS,
    },
    async () => {
      const { remote, worktree } = await legacyWorktree('current')

      await expect(getLocalVcsStatus(worktree)).resolves.toMatchObject({
        ok: true,
        status: { pushTargetRef: BRANCH, pushTargetIsDefaultRef: false },
      })
      await expect(pushCurrentBranch(worktree)).resolves.toMatchObject({
        ok: true,
        destination: { remote: 'origin', branch: BRANCH },
      })
      expect(await git(remote, ['log', '--format=%s', '-1', 'refs/heads/main'])).toBe('base')
      expect(await upstreamOf(worktree, BRANCH)).toBe('origin refs/heads/main')
    },
  )

  it(
    'reports main as the push target with push.default=upstream, so the default-branch gate asks',
    {
      timeout: REAL_GIT_TEST_TIMEOUT_MS,
    },
    async () => {
      /*
       * The user configured "push to the upstream", and the upstream is main. OpenWaggle keeps that
       * meaning but names main as the destination, so Push and Commit & push confirm first
       * (`targetsDefaultRef`) instead of writing main by accident.
       */
      const { worktree } = await legacyWorktree('upstream')

      await expect(getLocalVcsStatus(worktree)).resolves.toMatchObject({
        ok: true,
        status: { refName: BRANCH, pushTargetRef: 'main', pushTargetIsDefaultRef: true },
      })
    },
  )
})

describe('the Session Summary Push gate', () => {
  it.each(['unset', 'simple'] as const)(
    'pins the branch of the same name without asking, then pushes there, with push.default=%s',
    { timeout: REAL_GIT_TEST_TIMEOUT_MS },
    async (pushDefault) => {
      const { remote, worktree } = await legacyWorktree(pushDefault)

      const gate = await Effect.runPromise(planDefaultBranchAction(worktree, { action: 'push' }))

      expect(gate).toMatchObject({ ok: true, confirmation: null })
      if (!gate.ok) throw new Error('the gate refused the push')
      const revalidated = await Effect.runPromise(
        revalidateGitTarget(worktree, gate.targetIdentity, 'push'),
      )
      expect(revalidated).toMatchObject({
        matches: true,
        pinnedPushTarget: {
          sourceBranch: BRANCH,
          remote: 'origin',
          branch: BRANCH,
          replacesUpstream: true,
        },
      })

      const pushed = await pushCurrentBranch(
        worktree,
        undefined,
        revalidated.pinnedPushTarget ?? undefined,
      )
      expect(pushed).toMatchObject({ ok: true, destination: { remote: 'origin', branch: BRANCH } })
      expect(await git(remote, ['log', '--format=%s', '-1', 'refs/heads/main'])).toBe('base')
      expect(await upstreamOf(worktree, BRANCH)).toBe(`origin refs/heads/${BRANCH}`)
    },
  )

  it(
    'plans the question before a push that push.default=upstream sends to main',
    {
      timeout: REAL_GIT_TEST_TIMEOUT_MS,
    },
    async () => {
      const { worktree } = await legacyWorktree('upstream')

      const gate = await Effect.runPromise(planDefaultBranchAction(worktree, { action: 'push' }))

      // The plan carries the question; the window asks it and stops on Cancel.
      expect(gate).toMatchObject({ ok: true, confirmation: { title: 'Push to default ref?' } })
    },
  )
})
