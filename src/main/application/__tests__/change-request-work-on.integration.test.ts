import path from 'node:path'
import { SESSION_TITLE_MAX_LENGTH } from '@shared/session-title'
import { describe, expect, it, vi } from 'vitest'
import { createGitWorktree } from '../../adapters/git/worktree'
import { startProcessHolding } from '../../services/git/__tests__/mutation-lock-other-process.test-support'
import { readCheckoutBranch } from '../../adapters/sqlite-change-request-session-workspaces'
import { isRequestHeadBranch } from '../change-request-linked-session-branch'
import {
  FORK,
  git,
  page,
  repositories,
  SAME_REPOSITORY,
  workOn,
  workOnWith,
} from './change-request-work-on.test-support'

// A second's wait for another process's lock here, so the held-lock case does not wait minutes.
vi.mock('../../services/git/git-mutation-bounds', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../services/git/git-mutation-bounds')>()
  return { ...real, GIT_LOCAL_MUTATION_WAIT_LIMIT_MS: 1000 }
})

describe('workOnChangeRequestWith against real Git', () => {
  it("starts a Session on the request's own branch, which tracks it on origin", async () => {
    const { root, project, feature } = await repositories()
    const { run, created, links } = workOn(page(project, SAME_REPOSITORY))

    expect(await run).toEqual({
      status: 'started',
      sessionId: 'work-on-session-1',
      projectPath: project,
      branch: 'feature',
      pushesToRequest: true,
    })
    expect(created).toEqual([
      { projectPath: project, title: '#7 Fix', branch: 'feature', baseRef: 'origin/feature' },
    ])
    expect(links).toEqual([
      { url: SAME_REPOSITORY.url, title: 'Fix', headRef: 'feature', baseRef: 'main' },
    ])
    expect(await git(project, ['rev-parse', 'feature'])).toBe(feature)
    expect(await git(project, ['rev-parse', '--abbrev-ref', 'feature@{upstream}'])).toBe(
      'origin/feature',
    )
    expect(await git(project, ['symbolic-ref', '--short', 'HEAD'])).toBe('main')

    // The Session's first Run births its worktree on that branch, as birth calls this.
    const worktree = path.join(root, 'session-worktree')
    const born = await createGitWorktree(project, {
      path: worktree,
      branch: 'feature',
      baseRef: 'origin/feature',
    })
    expect(born.ok).toBe(true)
    // "Open in Changes" (story 33): the worktree is on the head; the project's checkout is not.
    const head = { provider: 'github', number: 7, headRef: 'feature' }
    expect(isRequestHeadBranch(await readCheckoutBranch(worktree), head)).toBe(true)
    expect(isRequestHeadBranch(await readCheckoutBranch(project), head)).toBe(false)
    expect(await readCheckoutBranch(path.join(root, 'gone'))).toBeNull()
  })

  it("gives a fork's head a branch of its own that tracks nothing", async () => {
    const { root, project, fork } = await repositories()
    const { run, created } = workOn(page(project, { ...FORK, title: `  ${'Long '.repeat(200)}` }))

    expect(await run).toMatchObject({
      status: 'started',
      branch: 'pr-8-patch',
      pushesToRequest: false,
    })
    // origin's unrelated `patch` branch is neither checked out nor tracked.
    expect(await git(project, ['rev-parse', 'pr-8-patch'])).toBe(fork)
    await expect(git(project, ['config', 'branch.pr-8-patch.remote'])).rejects.toThrow()
    expect(created[0]?.baseRef).toBe('refs/openwaggle/change-requests/8')
    // The Session is named after the request, cut at the longest title a Session takes.
    expect(created[0]?.title).toBe(`#8 ${'Long '.repeat(200)}`.slice(0, SESSION_TITLE_MAX_LENGTH))
    const worktree = path.join(root, 'fork-worktree')
    await git(project, ['worktree', 'add', worktree, 'pr-8-patch'])
    const head = { provider: 'github', number: 8, headRef: 'patch' }
    expect(isRequestHeadBranch(await readCheckoutBranch(worktree), head)).toBe(true)
  })

  // change-request-work-on-flow.ts passed no headCommit, so for a request the host calls its own
  // with no numbered ref, change-request-work-on-head.ts took the same-named branch at any commit.
  it("takes the head's branch only at the host's head commit when there is no numbered ref", async () => {
    const { project, main, feature } = await repositories()
    const request = { url: 'https://github.com/acme/app/pull/9', number: 9, headRef: 'feature' }
    const own = { ...request, crossRepository: false }

    const moved = await workOn(page(project, { ...own, headCommit: main })).run
    expect(moved).toMatchObject({ status: 'refused', reason: 'fetch-failed' })
    expect(moved.status === 'refused' && moved.message).toContain(
      "feature on origin is not at the pull request's head, so OpenWaggle did not take it",
    )

    expect(await workOn(page(project, { ...own, headCommit: feature })).run).toMatchObject({
      status: 'started',
      branch: 'feature',
    })
  })

  it('refuses a branch another worktree has checked out', async () => {
    const { root, project } = await repositories()
    const other = path.join(root, 'other')
    await git(project, ['worktree', 'add', '-b', 'feature', other, 'origin/feature'])
    const { run, created } = workOn(page(project, SAME_REPOSITORY))

    const result = await run
    expect(result).toMatchObject({ status: 'refused', reason: 'branch-checked-out' })
    expect(result.status === 'refused' && result.message).toContain(
      'Check out the branch in its own folder, or remove the other worktree first.',
    )
    expect(created).toEqual([])
  })

  // change-request-work-on-branch.ts took the lock with runWithGitMutationLocks inside
  // Effect.promise, so a lock another process kept became a defect.
  it('refuses as repository-busy while another OpenWaggle process keeps the lock', async () => {
    const { project } = await repositories()
    const holder = await startProcessHolding(path.join(project, '.git'))
    try {
      const { run, created } = workOn(page(project, SAME_REPOSITORY))

      const result = await run
      expect(result).toMatchObject({ status: 'refused', reason: 'repository-busy' })
      expect(result.status === 'refused' && result.message).toContain(
        `Another OpenWaggle process (number ${String(holder.pid)})`,
      )
      expect(created).toEqual([])
    } finally {
      holder.child.kill('SIGKILL')
    }
  })

  // change-request-work-on-flow.ts titled every Session `#N`, a GitLab merge request's too.
  it('titles a GitLab Session with the merge request sign', async () => {
    const { project } = await repositories()
    const read = page(project, SAME_REPOSITORY)
    const repository = { ...read.detail.repository, provider: 'gitlab' as const }
    const { run, created } = workOn({ ...read, detail: { ...read.detail, repository } })

    expect(await run).toMatchObject({ status: 'started' })
    expect(created[0]?.title).toBe('!7 Fix')
  })

  it("refuses the branch the project's own folder has checked out", async () => {
    const { project } = await repositories()
    await git(project, ['checkout', 'feature'])
    const { run, created } = workOn(page(project, SAME_REPOSITORY))

    expect(await run).toMatchObject({ status: 'refused', reason: 'branch-checked-out' })
    expect(created).toEqual([])
  })

  it("refuses a local branch with commits the request's head lacks", async () => {
    const { project, main } = await repositories()
    const tree = await git(project, ['rev-parse', `${main}^{tree}`])
    const local = await git(project, ['commit-tree', tree, '-p', main, '-m', 'local only'])
    await git(project, ['branch', 'feature', local])
    const { run, created } = workOn(page(project, SAME_REPOSITORY))

    expect(await run).toMatchObject({ status: 'refused', reason: 'branch-diverged' })
    expect(await git(project, ['rev-parse', 'feature'])).toBe(local)
    expect(created).toEqual([])
  })

  it('moves a local branch the head contains forward to the head', async () => {
    const { project, main, feature } = await repositories()
    await git(project, ['branch', 'feature', main])
    const { run } = workOn(page(project, SAME_REPOSITORY))

    expect(await run).toMatchObject({ status: 'started', branch: 'feature' })
    expect(await git(project, ['rev-parse', 'feature'])).toBe(feature)
  })

  it('refuses a request no project here holds, a missing folder and a merged request', async () => {
    const { root, project } = await repositories()
    const noProject = workOn(page(null, SAME_REPOSITORY))
    const missing = workOn(page(path.join(root, 'gone'), SAME_REPOSITORY))
    const merged = workOn(page(project, SAME_REPOSITORY, 'merged'))

    // change-request-work-on-flow.ts said "No project here holds …", not the decided sentence.
    expect(await noProject.run).toMatchObject({
      status: 'refused',
      reason: 'not-a-project',
      message:
        'This repository is not one of your projects. You can read and review the request. To work on it, add a clone of the repository as a project.',
    })
    expect(await missing.run).toMatchObject({ status: 'refused', reason: 'project-missing' })
    expect(await merged.run).toMatchObject({ status: 'refused', reason: 'request-closed' })
    expect([noProject, missing, merged].flatMap((attempt) => attempt.created)).toEqual([])
  })

  // Regression guard (#702): when origin is another repository (such as TanStack Source) and a
  // second remote (`github`) holds the request's repository, Work on this must fetch
  // refs/pull/<n>/head through `github` (not `origin`) and track `github/<head>` on same-repo PRs.
  it("fetches a fork's pull request through a matched non-origin remote instead of origin", async () => {
    const { root, project, fork, feature } = await repositories()
    const unrelatedOrigin = path.join(root, 'other-origin.git')
    await git(root, ['init', '--bare', '--initial-branch=main', unrelatedOrigin])
    // Move the bare repo that holds refs/pull/8/head from `origin` to `github`, leaving `origin`
    // pointing at an empty repository with no refs/pull/* at all.
    const githubBare = await git(project, ['remote', 'get-url', 'origin'])
    await git(project, ['remote', 'rename', 'origin', 'github'])
    await git(project, ['remote', 'add', 'origin', unrelatedOrigin])
    expect(await git(project, ['remote', 'get-url', 'github'])).toBe(githubBare)

    const seenTargets: { projectPath: string; host: string }[] = []
    const forkAttempt = workOnWith(page(project, { ...FORK, crossRepository: true }), {
      remoteName: (projectPath, repository) => {
        seenTargets.push({ projectPath, host: repository.host })
        return 'github'
      },
    })

    expect(await forkAttempt.call()).toMatchObject({
      status: 'started',
      projectPath: project,
      branch: 'pr-8-patch',
      pushesToRequest: false,
    })
    expect(seenTargets).toEqual([{ projectPath: project, host: 'github.com' }])
    expect(await git(project, ['rev-parse', 'pr-8-patch'])).toBe(fork)
    expect(forkAttempt.created[0]?.baseRef).toBe('refs/openwaggle/change-requests/8')

    // Same-repository request on the non-origin remote tracks `github/feature`, not `origin/feature`.
    const sameAttempt = workOnWith(page(project, { ...SAME_REPOSITORY, crossRepository: false }), {
      remoteName: () => 'github',
    })
    expect(await sameAttempt.call()).toMatchObject({
      status: 'started',
      branch: 'feature',
      pushesToRequest: true,
    })
    expect(await git(project, ['rev-parse', 'feature'])).toBe(feature)
    expect(await git(project, ['rev-parse', '--abbrev-ref', 'feature@{upstream}'])).toBe(
      'github/feature',
    )
    expect(sameAttempt.created[0]?.baseRef).toBe('github/feature')
  })
})
