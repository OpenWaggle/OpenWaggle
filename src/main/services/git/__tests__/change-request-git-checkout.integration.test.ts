import { realpath, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  git,
  repositories,
} from '../../../application/__tests__/change-request-work-on.test-support'
import { runGit } from '../../../adapters/git/run-git'
import { checkoutChangeRequestWithGit } from '../change-request-git-checkout'
import { fetchChangeRequestRef } from '../change-request-ref-fetch'

/*
 * A Session's checkout of a TanStack Source request (#702 PR 5). Source has no CLI adapter, so
 * `checkoutChangeRequest` answered "No supported source control provider."; Git checks it out now,
 * from the numbered ref Source serves, as Work on this fetches it.
 */

const GIT_OWN = { credential: null, advice: null }

function checkout(
  project: string,
  request: { number: number; headRef: string; headCommit?: string },
) {
  return checkoutChangeRequestWithGit({
    repositoryPath: project,
    remoteName: 'origin',
    request: { ...request, url: `https://source.example.test/@acme/app/pull/${request.number}` },
    signIn: GIT_OWN,
  })
}

describe('checking a request out with Git', () => {
  it("switches to the request's own branch, tracking it on the remote", async () => {
    const { project, feature } = await repositories()

    expect(await checkout(project, { number: 7, headRef: 'feature' })).toEqual({
      ok: true,
      reference: 'feature',
    })
    expect(await git(project, ['symbolic-ref', '--short', 'HEAD'])).toBe('feature')
    expect(await git(project, ['rev-parse', 'HEAD'])).toBe(feature)
    expect(await git(project, ['rev-parse', '--abbrev-ref', 'feature@{upstream}'])).toBe(
      'origin/feature',
    )
  })

  // change-request-work-on-head.ts fetched only refs/pull/<n>/head, which a TanStack Source
  // repository of its own does not serve (live, 27 Dec 2026: "couldn't find remote ref
  // refs/pull/6/head"); its request's head is the branch itself.
  it('takes the head from its branch when the host has no numbered ref for the request', async () => {
    const { project, feature } = await repositories()

    expect(await checkout(project, { number: 9, headRef: 'feature', headCommit: feature })).toEqual(
      { ok: true, reference: 'feature' },
    )
    expect(await git(project, ['rev-parse', 'HEAD'])).toBe(feature)
    expect(await git(project, ['rev-parse', '--abbrev-ref', 'feature@{upstream}'])).toBe(
      'origin/feature',
    )
  })

  it("never takes a same-named branch that does not hold the host's head", async () => {
    const { project, main, fork } = await repositories()

    expect(await checkout(project, { number: 9, headRef: 'feature' })).toMatchObject({ ok: false })
    expect(
      await checkout(project, { number: 9, headRef: 'feature', headCommit: fork }),
    ).toMatchObject({ ok: false })
    expect(await git(project, ['rev-parse', 'HEAD'])).toBe(main)
  })

  // change-request-ref-fetch.ts fetched only refs/pull/<n>/head, so a Session's adoption of a
  // TanStack Source request (live, 27 Dec 2026) failed with "couldn't find remote ref".
  it("adopts a request's head from its own branch when the host has no numbered ref", async () => {
    const { project, feature, fork } = await repositories()
    const url = 'https://source.example.test/@acme/app/pull/9'

    expect(await fetchChangeRequestRef(project, 'origin', url, GIT_OWN)).toMatchObject({
      ok: false,
    })
    expect(
      await fetchChangeRequestRef(project, 'origin', url, GIT_OWN, {
        branch: 'feature',
        commit: fork,
      }),
    ).toMatchObject({ ok: false })
    expect(
      await fetchChangeRequestRef(project, 'origin', url, GIT_OWN, {
        branch: 'feature',
        commit: feature,
      }),
    ).toEqual({ ok: true, reference: 'refs/openwaggle/change-requests/9' })
    expect(await git(project, ['rev-parse', 'refs/openwaggle/change-requests/9'])).toBe(feature)
  })

  it("gives a fork's head a branch of its own that tracks nothing", async () => {
    const { project, fork } = await repositories()

    expect(await checkout(project, { number: 8, headRef: 'patch' })).toEqual({
      ok: true,
      reference: 'pr-8-patch',
    })
    expect(await git(project, ['rev-parse', 'HEAD'])).toBe(fork)
    await expect(git(project, ['config', 'branch.pr-8-patch.remote'])).rejects.toThrow()
  })

  it('moves an existing branch forward, and refuses one with commits the head lacks', async () => {
    const { project, main, feature } = await repositories()
    await git(project, ['branch', 'feature', main])
    expect(await checkout(project, { number: 7, headRef: 'feature' })).toMatchObject({ ok: true })
    expect(await git(project, ['rev-parse', 'feature'])).toBe(feature)

    await git(project, ['commit', '--allow-empty', '-m', 'local only'])
    expect(await checkout(project, { number: 7, headRef: 'feature' })).toMatchObject({
      ok: false,
      message: expect.stringContaining('has commits the pull request'),
    })
  })

  // change-request-git-checkout.ts moved the branch with `git branch -f <branch> <target>`, and a
  // remote-tracking target set the branch up to track it, over the upstream the person had set.
  it("keeps a moved branch's upstream as it was, or none", async () => {
    const { root, project, main, feature } = await repositories()
    await git(project, ['remote', 'add', 'fork', path.join(root, 'origin.git')])
    await git(project, ['fetch', '-q', 'fork'])
    await git(project, ['branch', 'feature', main])
    await git(project, ['branch', '--set-upstream-to=fork/patch', 'feature'])

    expect(await checkout(project, { number: 7, headRef: 'feature' })).toMatchObject({ ok: true })
    expect(await git(project, ['rev-parse', 'feature'])).toBe(feature)
    expect(await git(project, ['rev-parse', '--abbrev-ref', 'feature@{upstream}'])).toBe(
      'fork/patch',
    )

    await git(project, ['switch', '-q', 'main'])
    await git(project, ['branch', '-D', 'feature'])
    await git(project, ['branch', 'feature', main])
    expect(await checkout(project, { number: 7, headRef: 'feature' })).toMatchObject({ ok: true })
    await expect(git(project, ['config', 'branch.feature.remote'])).rejects.toThrow()
  })

  // change-request-git-checkout.ts `switchToExistingBranch` switched first, so a fast-forward Git
  // then refused left the folder on the switched branch.
  it('leaves the folder on its branch when the moved branch cannot be checked out', async () => {
    const { project, main, feature } = await repositories()
    await git(project, ['branch', 'feature', main])
    // An untracked file the head adds stops Git from checking the head out over it.
    await writeFile(path.join(project, 'feature.txt'), 'local work')

    expect(await checkout(project, { number: 7, headRef: 'feature' })).toMatchObject({
      ok: false,
      message: expect.stringContaining('the folder stays on the branch it was on'),
    })
    expect(await git(project, ['symbolic-ref', '--short', 'HEAD'])).toBe('main')
    expect(await git(project, ['rev-parse', 'feature'])).toBe(feature)
  })

  // change-request-git-checkout.ts `switchToExistingBranch` looked at this folder only, and
  // `update-ref` moved a branch another worktree held, leaving its files behind the new head.
  it('refuses, and moves nothing, when another worktree has the branch checked out', async () => {
    const { root, project, main } = await repositories()
    const other = path.join(root, 'other')
    await git(project, ['worktree', 'add', '-q', '-b', 'feature', other, main])

    expect(await checkout(project, { number: 7, headRef: 'feature' })).toMatchObject({
      ok: false,
      message: expect.stringContaining(`feature is checked out in ${await realpath(other)}`),
    })
    expect(await git(project, ['rev-parse', 'feature'])).toBe(main)
    expect(await git(other, ['status', '--porcelain'])).toBe('')
    expect(await git(project, ['symbolic-ref', '--short', 'HEAD'])).toBe('main')
  })

  // change-request-git-checkout.ts moved the branch with `update-ref`, and a worktree stopped in a
  // rebase lists as detached, so branchWorktreeHolder did not see it hold the branch.
  it('moves nothing when a worktree stopped in a rebase is on the branch', async () => {
    const { root, project, main, feature } = await repositories()
    const author = path.join(root, 'author')
    await git(author, ['switch', '-q', 'feature'])
    await writeFile(path.join(author, 'later.txt'), 'later')
    await git(author, ['add', 'later.txt'])
    await git(author, ['commit', '-q', '-m', 'later'])
    await git(author, ['push', '-q', 'origin', 'feature:feature', 'feature:refs/pull/7/head'])
    const other = path.join(root, 'other')
    await git(project, ['worktree', 'add', '-q', '-b', 'feature', other, feature])
    await git(other, ['switch', '-q', '-c', 'conflict', main])
    await writeFile(path.join(other, 'feature.txt'), 'conflicting')
    await git(other, ['add', 'feature.txt'])
    await git(other, ['commit', '-q', '-m', 'conflict'])
    await git(other, ['switch', '-q', 'feature'])
    await runGit(other, ['rebase', 'conflict'])
    expect(await git(other, ['status', '--short', '--branch'])).toContain('no branch')

    expect(await checkout(project, { number: 7, headRef: 'feature' })).toMatchObject({
      ok: false,
      message: expect.stringContaining('feature is in use in another worktree'),
    })
    expect(await git(project, ['rev-parse', 'refs/heads/feature'])).toBe(feature)
    expect(await git(project, ['symbolic-ref', '--short', 'HEAD'])).toBe('main')
  })

  it('says how to sign in when the fetch fails', async () => {
    const { root, project } = await repositories()
    await git(project, ['remote', 'set-url', 'origin', `${root}/gone.git`])

    const result = await checkoutChangeRequestWithGit({
      repositoryPath: project,
      remoteName: 'origin',
      request: {
        number: 7,
        headRef: 'feature',
        url: 'https://source.example.test/@acme/app/pull/7',
      },
      signIn: { credential: null, advice: 'Save a token.' },
    })

    expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/Save a token\.$/u) })
  })
})
