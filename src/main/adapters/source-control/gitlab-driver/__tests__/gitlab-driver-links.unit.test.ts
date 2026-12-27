import { describe, expect, it } from 'vitest'
import { createGitlabChangeRequests } from '../gitlab-change-request-driver'
import { absoluteUrl, toActor } from '../gitlab-driver-schemas'
import {
  data,
  fakeGlab,
  HEAD,
  type GlabReply,
  HOST,
  mergeRequestData,
  ok,
  summaryNode,
  TARGET,
} from './gitlab-driver-fixtures'

/*
 * gitlab-driver-schemas.ts `absoluteUrl` and the `httpsLink` calls on GitLab's addresses. The
 * window hands a link to the operating system; before this, any address GitLab passed on (a
 * request's webUrl, a note's url, an avatar, a job's web_url, a status's target_url) reached it
 * whatever its scheme.
 */

function gitlab(replies: readonly GlabReply[]) {
  const fake = fakeGlab(replies)
  return { ...fake, driver: createGitlabChangeRequests({ glab: fake.glab }).driver }
}

const BUILT = `https://${HOST}/acme/platform/app/-/merge_requests/7`

describe('the addresses GitLab passes on', () => {
  it.each([
    ['/uploads/a.png', `https://${HOST}/uploads/a.png`],
    ['https://cdn.example.com/a.png', 'https://cdn.example.com/a.png'],
    ['//evil.example.com/a.png', null],
    ['javascript:alert(1)', null],
    ['file:///etc/passwd', null],
    ['http://h.example.com/a.png', null],
    [null, null],
  ] as const)('absoluteUrl takes %o as %o', (given, expected) => {
    expect(absoluteUrl(HOST, given)).toBe(expected)
  })

  it('toActor leaves out an avatar that is not https', () => {
    const actor = toActor(HOST, {
      username: 'mona',
      name: null,
      avatarUrl: 'javascript:x',
      bot: false,
    })
    expect(actor).toEqual({ login: 'mona', isBot: false })
  })

  it('mergeRequestUrl builds the address when GitLab gives one that is not https', async () => {
    const { driver } = gitlab([mergeRequestData(summaryNode({ webUrl: 'javascript:alert(1)' }))])
    expect(await driver.summary(TARGET)).toMatchObject({ ok: true, value: { url: BUILT } })
  })

  it("jobLog drops a job's web_url that is not https", async () => {
    const { driver } = gitlab([
      ok({ id: 91, name: 'test', web_url: 'file:///tmp/x' }),
      ok('one\n', { 'Content-Type': 'text/plain' }),
    ])
    expect(await driver.checkLogs?.(TARGET, { checkIds: ['job:91'], tailLines: 5 })).toMatchObject({
      ok: true,
      value: [{ url: null }],
    })
  })

  it("readChecks drops a status's target_url that is not https", async () => {
    const { driver } = gitlab([
      data({
        project: {
          onlyAllowMergeIfPipelineSucceeds: false,
          mergeRequest: { diffHeadSha: HEAD, headPipeline: null },
        },
      }),
      ok([
        {
          id: 7,
          name: 'external',
          status: 'success',
          target_url: 'javascript:alert(1)',
          description: null,
          started_at: null,
          finished_at: null,
        },
      ]),
    ])
    expect(await driver.checks?.(TARGET)).toMatchObject({
      ok: true,
      value: { checks: [{ id: 'status:7', url: null }] },
    })
  })
})
