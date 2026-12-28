import { describe, expect, it } from 'vitest'
import { createGitlabChangeRequests } from '../gitlab-change-request-driver'
import {
  data,
  fakeGlab,
  type GlabReply,
  HOST,
  http,
  queryOf,
  ranWithout,
  TARGET,
} from './gitlab-driver-fixtures'

/*
 * gitlab-api-refusal.ts `namedAccount`, issue #702 story 5. A GitLab failure the signed-in account
 * may explain (a project GitLab does not show, a bare 403) said "the glab account" and named
 * nobody, while GitHub's names its credential and account (`providerCredentialAccessHint`). The
 * driver now asks glab who it is once and says how to use another account. The bodies are
 * GitLab's own (`{"message":"403 Forbidden"}`).
 */

function gitlab(replies: readonly GlabReply[]) {
  const fake = fakeGlab(replies)
  return { ...fake, driver: createGitlabChangeRequests({ glab: fake.glab }).driver }
}

const MONA = data({ currentUser: { username: 'mona' } })
const NOBODY = data({ currentUser: null })
const NO_PROJECT = data({ project: null })
const SIGNED_IN_HINT = `OpenWaggle used the glab account mona for ${HOST}. GitLab calls use glab's own sign-in, which Settings does not change: if another account has access, run \`glab auth login --hostname ${HOST}\` as that account.`
const ANONYMOUS_HINT = `glab named no account signed in to ${HOST}, so GitLab may have answered an anonymous caller. Run \`glab auth login --hostname ${HOST}\` as an account that has access.`
const NOT_SHOWN = `GitLab at ${HOST} has no project acme/platform/app, or the account cannot see it.`

describe('a GitLab failure the account may explain', () => {
  it.each([
    { who: 'a signed-in account', viewer: MONA, hint: SIGNED_IN_HINT },
    // A signed-out glab calls anonymously, so GitLab hides a private project rather than refusing.
    { who: 'no account', viewer: NOBODY, hint: ANONYMOUS_HINT },
    // A viewer read that fails names nobody, and the hint still says how to sign in.
    {
      who: 'an unreadable viewer',
      viewer: ranWithout('dial tcp: i/o timeout'),
      hint: ANONYMOUS_HINT,
    },
  ])('names $who when GitLab does not show the project', async ({ viewer, hint }) => {
    const { driver, calls } = gitlab([NO_PROJECT, viewer])
    const read = await driver.defaultBranch?.(TARGET)
    expect(read).toEqual({ ok: false, code: 'not-found', message: `${NOT_SHOWN} ${hint}` })
    expect(queryOf(calls[1])).toContain('currentUser { username }')
  })

  it('names the account on a bare 403 of a write', async () => {
    const { driver, calls } = gitlab([http(403, { message: '403 Forbidden' }), MONA])
    expect(await driver.comment?.(TARGET, 'Looks good')).toEqual({
      ok: false,
      code: 'forbidden',
      message: `403 Forbidden The account may not do this. ${SIGNED_IN_HINT}`,
    })
    expect(calls).toHaveLength(2)
  })

  it('asks no account for a 403 that gives a reason about the request itself', async () => {
    const { driver, calls } = gitlab([
      http(403, { message: '403 Forbidden - Job is not retryable' }),
    ])
    expect(await driver.comment?.(TARGET, 'x')).toEqual({
      ok: false,
      code: 'forbidden',
      message: '403 Forbidden - Job is not retryable',
    })
    expect(calls).toHaveLength(1)
  })

  it('asks no account when a read only misses the merge request', async () => {
    const { driver, calls } = gitlab([data({ project: { mergeRequest: null } })])
    expect(await driver.summary?.(TARGET)).toMatchObject({ ok: false, code: 'no-change-request' })
    expect(calls).toHaveLength(1)
  })
})
