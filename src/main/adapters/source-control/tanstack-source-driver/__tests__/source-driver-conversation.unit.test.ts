import { describe, expect, it } from 'vitest'
import { TANSTACK_SOURCE_CHANGE_REQUEST_CAPABILITIES } from '../tanstack-source-change-request-driver'
import { bodyOf, HEAD, pathOf, refusal, reply, TARGET } from './source-fake-server'
import { pull, sourceDriver } from './source-replies'

/* Write routes and bodies come from Source's API reference; no write went to a real host. */

const OTHER = 'c0c1c2c3c4c5c6c7c8c9c0c1c2c3c4c5c6c7c8c9'

describe('TanStack Source conversation writes', () => {
  it('comments, edits a comment, replies to and resolves a thread, with a write credential', async () => {
    const { driver, requests, asked } = sourceDriver([
      reply({ id: 1 }),
      reply({}),
      reply({}),
      reply({}),
    ])

    expect(await driver.comment?.(TARGET, 'Looks good')).toMatchObject({ ok: true, value: null })
    expect(
      await driver.updateComment?.(TARGET, { commentId: '41', kind: 'comment', body: 'Fixed' }),
    ).toMatchObject({ ok: true })
    expect(await driver.replyToThread?.(TARGET, { threadId: '31', body: 'Done' })).toMatchObject({
      ok: true,
    })
    expect(
      await driver.setThreadResolved?.(TARGET, { threadId: '31', resolved: true }),
    ).toMatchObject({ ok: true })

    expect(requests.map((request) => [request.method, pathOf(request), bodyOf(request)])).toEqual([
      ['POST', '/repos/acme/app/issues/7/comments', { body: 'Looks good' }],
      ['PATCH', '/repos/acme/app/issues/comments/41', { body: 'Fixed' }],
      ['POST', '/repos/acme/app/pulls/7/comments', { replyTo: 31, body: 'Done' }],
      ['PUT', '/repos/acme/app/pulls/7/threads/31', { resolved: true }],
    ])
    expect(asked.every((entry) => entry.operation === 'write')).toBe(true)
  })

  it('refuses a comment or thread id that is not a number before sending', async () => {
    const { driver, requests } = sourceDriver([])

    expect(await driver.replyToThread?.(TARGET, { threadId: '../1', body: 'x' })).toMatchObject({
      ok: false,
      code: 'not-found',
    })
    expect(
      await driver.updateComment?.(TARGET, { commentId: 'abc', kind: 'review', body: 'x' }),
    ).toMatchObject({ ok: false })
    expect(requests).toHaveLength(0)
  })

  it('submits a review with line comments pinned to the head they were written on', async () => {
    const { driver, requests } = sourceDriver([
      reply(pull()),
      reply({ id: 9, state: 'CHANGES_REQUESTED' }),
    ])

    const outcome = await driver.submitReview?.(TARGET, {
      verdict: 'request-changes',
      body: 'Two things',
      expectedHeadCommit: HEAD,
      comments: [
        { path: 'src/thing.ts', line: 4, side: 'right', startLine: 2, body: 'Rename this' },
        { path: 'src/old-name.ts', line: 1, side: 'left', body: 'Why removed?' },
      ],
    })

    expect(outcome).toMatchObject({ ok: true })
    expect(pathOf(requests[1])).toBe('/repos/acme/app/pulls/7/reviews')
    expect(bodyOf(requests[1])).toEqual({
      verdict: 'changes_requested',
      body: 'Two things',
      comments: [
        {
          path: 'src/thing.ts',
          side: 'new',
          line: 4,
          startLine: 2,
          commitId: HEAD,
          body: 'Rename this',
        },
        { path: 'src/old-name.ts', side: 'old', line: 1, commitId: HEAD, body: 'Why removed?' },
      ],
    })
  })

  it('refuses a review whose head moved, before sending it', async () => {
    const { driver, requests } = sourceDriver([reply(pull({ headSha: OTHER }))])

    const outcome = await driver.submitReview?.(TARGET, {
      verdict: 'comment',
      body: '',
      expectedHeadCommit: HEAD,
      comments: [{ path: 'a.ts', line: 1, side: 'right', body: 'x' }],
    })

    expect(outcome).toMatchObject({ ok: false, code: 'head-moved' })
    expect(requests).toHaveLength(1)
  })

  it('answers a refused line comment as a moved head only when the head moved', async () => {
    const input = {
      verdict: 'comment',
      body: '',
      expectedHeadCommit: HEAD,
      comments: [{ path: 'a.ts', line: 1, side: 'right', body: 'x' }],
    } as const
    const moved = sourceDriver([
      reply(pull()),
      refusal(422, 'Not the head'),
      reply(pull({ headSha: OTHER })),
    ])
    expect(await moved.driver.submitReview?.(TARGET, input)).toMatchObject({
      ok: false,
      code: 'head-moved',
    })

    const notInDiff = sourceDriver([
      reply(pull()),
      refusal(422, 'Line 1 is not in the diff'),
      reply(pull()),
    ])
    expect(await notInDiff.driver.submitReview?.(TARGET, input)).toMatchObject({
      ok: false,
      code: 'rejected',
      message: expect.stringContaining('Line 1 is not in the diff'),
    })
  })

  // source-driver-conversation.ts `updatePullRequest` refused any base change as undocumented,
  // though the live host took `base` on the same PATCH (27 Dec 2026, recorded reply `{ ok: true }`).
  it('edits the title, the description and the base', async () => {
    const { driver, requests } = sourceDriver([reply({ ok: true }), reply({ ok: true })])

    expect(TANSTACK_SOURCE_CHANGE_REQUEST_CAPABILITIES.editBase).toBe(true)
    expect(await driver.update?.(TARGET, { title: 'New title' })).toMatchObject({ ok: true })
    expect(await driver.update?.(TARGET, { baseRef: 'release' })).toMatchObject({ ok: true })
    expect(requests.map((request) => [request.method, pathOf(request), bodyOf(request)])).toEqual([
      ['PATCH', '/repos/acme/app/pulls/7', { title: 'New title' }],
      ['PATCH', '/repos/acme/app/pulls/7', { base: 'release' }],
    ])
  })

  it('refuses an empty or dot base before sending anything', async () => {
    const { driver, requests } = sourceDriver([])

    expect(await driver.update?.(TARGET, { baseRef: '..' })).toMatchObject({ ok: false })
    expect(requests).toHaveLength(0)
  })

  it('adds labels in one call and removes them one by one', async () => {
    const { driver, requests } = sourceDriver([reply({}), reply({}), reply({})])

    await driver.setLabels?.(TARGET, { labels: ['bug', 'ui'], applied: true })
    await driver.setLabels?.(TARGET, { labels: ['bug', 'needs info'], applied: false })

    expect(requests.map((request) => `${request.method} ${pathOf(request)}`)).toEqual([
      'POST /repos/acme/app/issues/7/labels',
      'DELETE /repos/acme/app/issues/7/labels/bug',
      'DELETE /repos/acme/app/issues/7/labels/needs%20info',
    ])
    expect(bodyOf(requests[0])).toEqual({ labels: ['bug', 'ui'] })
  })

  it('lists label and reviewer candidates with what is applied', async () => {
    const { driver } = sourceDriver([
      reply([
        { name: 'bug', color: 'd73a4a', description: '', items: 3 },
        { name: 'ui', color: 'BFD4F2' },
      ]),
      reply(pull()),
      reply([
        { username: 'hubot', displayName: 'Hu Bot' },
        { username: 'octo', displayName: null },
      ]),
      reply(pull()),
    ])

    expect(await driver.labelCandidates?.(TARGET)).toMatchObject({
      ok: true,
      value: {
        candidates: [
          { name: 'bug', color: 'd73a4a', applied: true },
          { name: 'ui', applied: false },
        ],
        truncated: false,
      },
    })
    expect(await driver.reviewerCandidates?.(TARGET, 'hu')).toMatchObject({
      ok: true,
      value: {
        candidates: [
          { id: 'hubot', login: 'hubot', name: 'Hu Bot', kind: 'user', requested: true },
        ],
        truncated: false,
      },
    })
  })

  it('requests and removes reviewers by username, and refuses a team', async () => {
    const { driver, requests } = sourceDriver([reply({ reviewRequests: ['octo'] })])

    await driver.setReviewers?.(TARGET, {
      reviewers: [{ id: 'octo', kind: 'user' }],
      requested: true,
    })
    expect(bodyOf(requests[0])).toEqual({ add: ['octo'] })
    expect(
      await driver.setReviewers?.(TARGET, {
        reviewers: [{ id: 'acme/core', kind: 'team' }],
        requested: false,
      }),
    ).toMatchObject({ ok: false, code: 'unsupported' })
  })
})
