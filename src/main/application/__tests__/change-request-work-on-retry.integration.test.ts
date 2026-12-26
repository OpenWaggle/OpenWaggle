import { describe, expect, it } from 'vitest'
import { FORK, page, repositories, workOnWith } from './change-request-work-on.test-support'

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
})
