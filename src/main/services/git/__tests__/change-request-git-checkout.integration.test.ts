import { realpath, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  git,
  repositories,
} from '../../../application/__tests__/change-request-work-on.test-support'
import { checkoutChangeRequestWithGit } from '../change-request-git-checkout'

/*
 * A Session's checkout of a TanStack Source request (#702 PR 5). Source has no CLI adapter, so
 * `checkoutChangeRequest` answered "No supported source control provider."; Git checks it out now,
 * from the numbered ref Source serves, as Work on this fetches it.
 */

const GIT_OWN = { credential: null, advice: null }

function checkout(project: string, request: { number: number; headRef: string }) {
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
