import { describe, expect, it } from 'vitest'
import { createGitlabChangeRequests } from '../gitlab-change-request-driver'
import {
  data,
  fakeGlab,
  type GlabReply,
  HEAD,
  HOST,
  http,
  mergeRequestData,
  queryOf,
  TARGET,
} from './gitlab-driver-fixtures'

/*
 * gitlab-api-client.ts `exchange` with gitlab-api-refusal.ts. GitLab answers 401 to a signed-in
 * account that may not do a write (the author approving, a Reporter merging), and before the viewer
 * check every such refusal read "glab is not signed in" with a sign-in prompt. The 401 body is
 * GitLab's own (`{"message":"401 Unauthorized"}`, read from gitlab.com with glab 1.135.0).
 */

function gitlab(replies: readonly GlabReply[]) {
  const fake = fakeGlab(replies)
  return { ...fake, driver: createGitlabChangeRequests({ glab: fake.glab }).driver }
}

const UNAUTHORIZED = http(401, { message: '401 Unauthorized' })

describe('A GitLab write answered 401', () => {
  it('writeUnauthorized answers forbidden, with no sign-in prompt, when someone is signed in', async () => {
    const { driver, calls } = gitlab([UNAUTHORIZED, data({ currentUser: { username: 'mona' } })])
    const refused = await driver.runAction?.(TARGET, { action: 'disable-auto-merge' })
    expect(refused).toEqual({
      ok: false,
      code: 'forbidden',
      message: `401 Unauthorized GitLab refused this for @mona, who is signed in to ${HOST}: the account may not do it.`,
    })
    expect(queryOf(calls[1])).toContain('currentUser { username }')
  })

  it('writeUnauthorized refuses a merge the same way', async () => {
    const { driver } = gitlab([
      mergeRequestData({
        squash: false,
        squashOnMerge: false,
        squashReadOnly: false,
        diffHeadSha: HEAD,
      }),
      UNAUTHORIZED,
      data({ currentUser: { username: 'mona' } }),
    ])
    expect(
      await driver.runAction?.(TARGET, {
        action: 'merge',
        method: 'merge',
        expectedHeadCommit: HEAD,
      }),
    ).toMatchObject({ ok: false, code: 'forbidden' })
  })

  it('writeUnauthorized keeps the sign-in prompt when glab is signed out', async () => {
    // A signed-out glab calls anonymously, so the viewer query answers no user.
    const { driver } = gitlab([UNAUTHORIZED, data({ currentUser: null })])
    expect(await driver.runAction?.(TARGET, { action: 'disable-auto-merge' })).toMatchObject({
      ok: false,
      code: 'not-authenticated',
      attention: { kind: 'not-signed-in', host: HOST },
    })
  })

  it('writeUnauthorized keeps the sign-in prompt when the viewer query is refused too', async () => {
    const { driver } = gitlab([UNAUTHORIZED, UNAUTHORIZED])
    expect(await driver.runAction?.(TARGET, { action: 'disable-auto-merge' })).toMatchObject({
      ok: false,
      code: 'not-authenticated',
    })
  })

  it('asks no viewer for a read answered 401', async () => {
    const { driver, calls } = gitlab([UNAUTHORIZED])
    expect(await driver.detail(TARGET)).toMatchObject({ ok: false, code: 'not-authenticated' })
    expect(calls).toHaveLength(1)
  })
})
