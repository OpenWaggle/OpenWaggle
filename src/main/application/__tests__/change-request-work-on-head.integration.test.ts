import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  git,
  page,
  repositories,
  SAME_REPOSITORY,
  workOn,
} from './change-request-work-on.test-support'

/*
 * Same repository or fork, and the branch's upstream (#743): change-request-work-on-head.ts
 * decided from Git alone, change-request-work-on-branch.ts rewrote an existing branch's upstream,
 * and a head name Git refuses was sent to the network first.
 */

const FORK_OF_MAIN = {
  url: 'https://github.com/acme/app/pull/9',
  number: 9,
  headRef: 'main',
  crossRepository: true,
}

describe('Work on this, by what the host says of the head', () => {
  // change-request-work-on-head.ts:109 took a fork's head that origin/main holds for origin's own.
  it("gives a fork's head its own branch though the remote's branch of its name holds it", async () => {
    const { project } = await repositories()
    await git(project, ['push', 'origin', 'main:refs/pull/9/head'])
    const { run } = workOn(page(project, FORK_OF_MAIN))

    expect(await run).toMatchObject({
      status: 'started',
      branch: 'pr-9-main',
      pushesToRequest: false,
    })
  })

  // change-request-work-on-branch.ts:125 set --set-upstream-to over the branch's own upstream.
  it("keeps an existing branch's upstream, and says so", async () => {
    const { project } = await repositories()
    await git(project, ['branch', '--track', 'feature', 'origin/main'])
    const { run } = workOn(page(project, { ...SAME_REPOSITORY, crossRepository: false }))

    expect(await run).toMatchObject({
      status: 'started',
      branch: 'feature',
      pushesToRequest: false,
      warning:
        'Your branch feature already tracks origin/main, so OpenWaggle left it as it was: a push goes there, not to the pull request.',
    })
    expect(await git(project, ['rev-parse', '--abbrev-ref', 'feature@{upstream}'])).toBe(
      'origin/main',
    )
  })

  // change-request-work-on-head.ts checked the head's name only after fetching it.
  it('refuses a head name Git refuses before it reaches the network', async () => {
    const { root, project } = await repositories()
    await git(project, ['remote', 'set-url', 'origin', path.join(root, 'gone.git')])
    const { run } = workOn(page(project, { ...SAME_REPOSITORY, headRef: 'bad..name' }))

    expect(await run).toMatchObject({
      status: 'refused',
      reason: 'unsupported',
      message: "The pull request's branch bad..name is not a name Git accepts here.",
    })
  })
})
