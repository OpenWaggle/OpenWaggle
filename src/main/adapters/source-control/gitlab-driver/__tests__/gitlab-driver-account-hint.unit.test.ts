import { Schema } from '@shared/schema'
import { describe, expect, it } from 'vitest'
import { createGitlabApi } from '../gitlab-api-client'
import { createAccountNamer, VIEWER_MEMORY_MS } from '../gitlab-api-refusal'
import { createGitlabChangeRequests } from '../gitlab-change-request-driver'
import {
  data,
  fakeGlab,
  type GlabReply,
  HOST,
  http,
  PROJECT,
  queryOf,
  ranWithout,
  TARGET,
} from './gitlab-driver-fixtures'

/*
 * gitlab-api-refusal.ts `createAccountNamer`, issue #702 story 5. A GitLab failure the signed-in account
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

  // Review 1a of #702 PR 5c: every unmapped REST 404 got the account hint and a second glab run.
  it.each([
    { what: 'a ref already deleted', message: '404 Branch Not Found', named: false },
    { what: 'a job GitLab no longer has', message: '404 Job Not Found', named: false },
    // GitLab answers this for a private project the caller may not see.
    { what: 'a project the account may not see', message: '404 Project Not Found', named: true },
  ])(
    'names the account for a REST 404 only when it is $what that the account explains',
    async ({ message, named }) => {
      const { glab, calls } = fakeGlab([http(404, { message }), MONA])
      const nameAccount = createAccountNamer(glab)
      const read = await createGitlabApi(glab, HOST).rest(
        { path: `${PROJECT}/jobs/91` },
        Schema.Unknown,
      )
      const outcome = await nameAccount(read, HOST)
      expect(outcome).toEqual({
        ok: false,
        code: 'not-found',
        message: named ? `${message} ${SIGNED_IN_HINT}` : message,
      })
      expect(calls).toHaveLength(named ? 2 : 1)
    },
  )

  // Short review s1a of #702 PR 5c: `known` was set after the await, so two failures on one host
  // before glab answered each ran their own viewer query.
  it('asks glab who is signed in once for failures that arrive together', async () => {
    const fake = fakeGlab([NO_PROJECT, NO_PROJECT, MONA, MONA])
    const { driver } = createGitlabChangeRequests({ glab: fake.glab })
    const [first, second] = await Promise.all([
      driver.defaultBranch?.(TARGET),
      driver.defaultBranch?.(TARGET),
    ])
    expect(messageOf(first)).toBe(`${NOT_SHOWN} ${SIGNED_IN_HINT}`)
    expect(messageOf(second)).toBe(`${NOT_SHOWN} ${SIGNED_IN_HINT}`)
    expect(fake.calls.filter((call) => queryOf(call).includes('currentUser'))).toHaveLength(1)
  })

  // Review 1a of #702 PR 5c: a watch on a hidden project asked glab who it is on each failed read.
  it('asks glab who is signed in once per host for five minutes', async () => {
    let now = Date.UTC(2027, 0, 1)
    const fake = fakeGlab([NO_PROJECT, MONA, NO_PROJECT, NO_PROJECT, MONA])
    const { driver } = createGitlabChangeRequests({ glab: fake.glab, now: () => now })
    await driver.defaultBranch?.(TARGET)
    now += VIEWER_MEMORY_MS - 1
    expect(messageOf(await driver.defaultBranch?.(TARGET))).toBe(`${NOT_SHOWN} ${SIGNED_IN_HINT}`)
    now += 1
    await driver.defaultBranch?.(TARGET)
    expect(fake.calls.filter((call) => queryOf(call).includes('currentUser'))).toHaveLength(2)
  })
})

function messageOf(outcome: { readonly ok: boolean; readonly message?: string } | undefined) {
  return outcome?.message ?? ''
}
