import { describe, expect, it } from 'vitest'
import {
  FORK,
  git,
  page,
  repositories,
  SAME_REPOSITORY,
  workOnWith,
} from './change-request-work-on.test-support'

/* Which Session a Work on this call answers as the one it already started (#743 review 2a). */

describe('Work on this, finding the Session it started', () => {
  // change-request-work-on-flow.ts:186 looked for [headRef, pr-<n>-<headRef>] on every request.
  it("leaves a Session on a fork request's bare head name alone, and starts its own", async () => {
    const { project } = await repositories()
    const { call, created } = workOnWith(page(project, { ...FORK, crossRepository: true }), {
      existing: [{ branch: 'patch', linked: false }],
    })

    expect(await call()).toMatchObject({
      status: 'started',
      sessionId: 'work-on-session-1',
      branch: 'pr-8-patch',
      pushesToRequest: false,
    })
    expect(created).toHaveLength(1)
  })

  it('takes the bare name, when the host does not say, only from a Session linking the request', async () => {
    const { project } = await repositories()
    const unlinked = workOnWith(page(project, FORK), {
      existing: [{ branch: 'patch', linked: false }],
    })
    const linked = workOnWith(page(project, FORK), {
      existing: [{ branch: 'patch', linked: true }],
    })

    expect(await unlinked.call()).toMatchObject({ sessionId: 'work-on-session-1' })
    expect(await linked.call()).toMatchObject({ sessionId: 'existing-session-1', branch: 'patch' })
    expect(linked.created).toEqual([])
  })

  // change-request-work-on-flow.ts answered a found Session with pushesToRequest: true and no
  // warning, though its branch kept its own upstream on the first call.
  it('says again on a retry that a branch kept its own upstream', async () => {
    const { project } = await repositories()
    await git(project, ['branch', '--track', 'feature', 'origin/main'])
    const { call } = workOnWith(page(project, { ...SAME_REPOSITORY, crossRepository: false }))

    const first = await call()
    const retry = await call()

    expect(retry).toEqual(first)
    expect(retry).toMatchObject({
      sessionId: 'work-on-session-1',
      pushesToRequest: false,
      warning:
        'Your branch feature already tracks origin/main, so OpenWaggle left it as it was: a push goes there, not to the pull request.',
    })
  })

  // change-request-work-on-branch.ts:69 told the person to push a branch that pushes nowhere.
  it("says to delete or rename a fork's branch the head no longer contains", async () => {
    const { project, main } = await repositories()
    await git(project, ['branch', 'pr-8-patch', main])
    await git(project, ['commit', '--allow-empty', '-m', 'old head'])
    await git(project, ['branch', '-f', 'pr-8-patch', 'HEAD'])
    const { call, created } = workOnWith(page(project, { ...FORK, crossRepository: true }))

    expect(await call()).toEqual({
      status: 'refused',
      reason: 'branch-diverged',
      message:
        "Your local branch pr-8-patch has commits the pull request's head does not have, usually because the head was force-pushed or rebased since you last worked on it. Delete or rename pr-8-patch, then choose Work on this again.",
    })
    expect(created).toEqual([])
  })
})
