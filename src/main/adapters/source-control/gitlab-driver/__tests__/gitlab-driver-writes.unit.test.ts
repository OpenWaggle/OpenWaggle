import { describe, expect, it } from 'vitest'
import { createGitlabChangeRequests } from '../gitlab-change-request-driver'
import {
  bodyOf,
  data,
  fakeGlab,
  type GlabReply,
  http,
  mergeRequestData,
  methodOf,
  ok,
  pathOf,
  PROJECT,
  queryOf,
  ranWithout,
  TARGET,
  variablesOf,
} from './gitlab-driver-fixtures'

function gitlab(replies: readonly GlabReply[]) {
  const fake = fakeGlab(replies)
  return { ...fake, driver: createGitlabChangeRequests({ glab: fake.glab }).driver }
}

const MR = `${PROJECT}/merge_requests/7`
const NOTE = 'gid://gitlab/DiffNote/4551217653'
const THREAD = 'gid://gitlab/Discussion/ce61e6405b2404e0943a4255dda420177974d7ff'

describe('GitLab conversation writes', () => {
  it('comments, edits, replies and resolves through the REST notes and discussions', async () => {
    const { driver, calls } = gitlab([http(201, {}), ok({}), http(201, {}), ok({})])
    expect(await driver.comment?.(TARGET, 'Looks good')).toEqual({ ok: true, value: null })
    expect(
      await driver.updateComment?.(TARGET, {
        commentId: NOTE,
        kind: 'review-comment',
        body: 'Edited',
      }),
    ).toEqual({
      ok: true,
      value: null,
    })
    expect(await driver.replyToThread?.(TARGET, { threadId: THREAD, body: 'Done' })).toEqual({
      ok: true,
      value: null,
    })
    expect(await driver.setThreadResolved?.(TARGET, { threadId: THREAD, resolved: true })).toEqual({
      ok: true,
      value: null,
    })
    expect(calls.map((call) => [methodOf(call), pathOf(call), bodyOf(call)])).toEqual([
      ['POST', `${MR}/notes`, { body: 'Looks good' }],
      ['PUT', `${MR}/notes/4551217653`, { body: 'Edited' }],
      [
        'POST',
        `${MR}/discussions/ce61e6405b2404e0943a4255dda420177974d7ff/notes`,
        { body: 'Done' },
      ],
      ['PUT', `${MR}/discussions/ce61e6405b2404e0943a4255dda420177974d7ff`, { resolved: true }],
    ])
  })

  it('refuses an id it did not give out, without calling GitLab', async () => {
    const { driver, calls } = gitlab([])
    expect(
      await driver.updateComment?.(TARGET, { commentId: '12', kind: 'comment', body: 'x' }),
    ).toMatchObject({
      ok: false,
      code: 'invalid-target',
    })
    expect(
      await driver.replyToThread?.(TARGET, { threadId: 'gid://gitlab/Discussion/../x', body: 'x' }),
    ).toMatchObject({
      ok: false,
      code: 'invalid-target',
    })
    expect(calls).toHaveLength(0)
  })

  it('says a comment whose answer was lost may have been posted', async () => {
    const { driver } = gitlab([ranWithout('read: connection reset by peer')])
    const failure = await driver.comment?.(TARGET, 'Hi')
    expect(failure?.ok ? '' : failure?.message).toContain('outcome is not known')
  })

  it("reacts to a comment, and to the description through the request's global id", async () => {
    const { driver, calls } = gitlab([
      data({ awardEmojiAdd: { errors: [] } }),
      mergeRequestData({ id: 'gid://gitlab/MergeRequest/700' }),
      data({ awardEmojiRemove: { errors: [] } }),
    ])
    expect(
      await driver.setReaction?.(TARGET, { subjectId: NOTE, content: 'hooray', reacted: true }),
    ).toEqual({
      ok: true,
      value: null,
    })
    expect(await driver.setReaction?.(TARGET, { content: 'thumbs-up', reacted: false })).toEqual({
      ok: true,
      value: null,
    })
    expect(variablesOf(calls[0])).toEqual({ input: { awardableId: NOTE, name: 'tada' } })
    expect(queryOf(calls[2])).toContain('awardEmojiRemove(input: $input)')
    expect(variablesOf(calls[2])).toEqual({
      input: { awardableId: 'gid://gitlab/MergeRequest/700', name: 'thumbsup' },
    })
  })

  it('takes an award already given as done, and reports any other refusal', async () => {
    const { driver } = gitlab([
      data({ awardEmojiAdd: { errors: ['Name has already been taken'] } }),
      data({ awardEmojiAdd: { errors: ['Awardable is locked'] } }),
    ])
    const reaction = { subjectId: NOTE, content: 'heart', reacted: true } as const
    expect(await driver.setReaction?.(TARGET, reaction)).toEqual({ ok: true, value: null })
    expect(await driver.setReaction?.(TARGET, reaction)).toMatchObject({
      ok: false,
      code: 'rejected',
    })
  })

  it('edits the title, description and target branch in one write', async () => {
    const { driver, calls } = gitlab([ok({ draft: false }), ok({})])
    await driver.update?.(TARGET, { title: 'New', body: 'Text', baseRef: 'release' })
    expect([methodOf(calls[1]), pathOf(calls[1]), bodyOf(calls[1])]).toEqual([
      'PUT',
      MR,
      { title: 'New', description: 'Text', target_branch: 'release' },
    ])
  })

  it('titleToSave keeps a draft one when its title is edited without the prefix', async () => {
    // The page shows a draft's title without "Draft: ", so the edit form sends it without.
    const { driver, calls } = gitlab([ok({ draft: true }), ok({})])
    await driver.update?.(TARGET, { title: 'New' })
    expect([methodOf(calls[0]), pathOf(calls[0])]).toEqual(['GET', MR])
    expect(bodyOf(calls[1])).toEqual({ title: 'Draft: New' })
  })

  it('reads no draft state for an edit that leaves the title', async () => {
    const { driver, calls } = gitlab([ok({})])
    await driver.update?.(TARGET, { body: 'Text' })
    expect(calls).toHaveLength(1)
  })

  it('names a merge request that is gone', async () => {
    const { driver } = gitlab([http(404, { message: '404 Not found' })])
    expect(await driver.comment?.(TARGET, 'x')).toMatchObject({
      ok: false,
      code: 'no-change-request',
    })
  })
})

describe('GitLab labels and reviewers', () => {
  it('lists labels with the ones applied, and adds or removes them by name', async () => {
    const { driver, calls } = gitlab([
      data({
        project: {
          labels: {
            pageInfo: { hasNextPage: true },
            nodes: [
              { title: 'bug', color: '#d73a4a', description: 'Broken' },
              { title: 'docs', color: '#0075ca', description: null },
            ],
          },
          mergeRequest: { labels: { nodes: [{ title: 'bug' }] } },
        },
      }),
      ok({}),
      ok({}),
    ])
    expect(await driver.labelCandidates?.(TARGET)).toEqual({
      ok: true,
      value: {
        candidates: [
          { name: 'bug', color: 'd73a4a', description: 'Broken', applied: true },
          { name: 'docs', color: '0075ca', applied: false },
        ],
        truncated: true,
      },
    })
    await driver.setLabels?.(TARGET, { labels: ['docs', 'ui'], applied: true })
    await driver.setLabels?.(TARGET, { labels: ['bug'], applied: false })
    expect(calls.slice(1).map(bodyOf)).toEqual([
      { add_labels: 'docs,ui' },
      { remove_labels: 'bug' },
    ])
  })

  it('lists project members as reviewers by username and requests or removes them', async () => {
    const { driver, calls } = gitlab([
      data({
        project: {
          projectMembers: {
            pageInfo: { hasNextPage: false },
            nodes: [
              { user: { username: 'hubot', name: 'Hu Bot', avatarUrl: null, bot: true } },
              { user: null },
            ],
          },
          mergeRequest: { reviewers: { nodes: [{ username: 'hubot' }] } },
        },
      }),
      data({ mergeRequestSetReviewers: { errors: [] } }),
    ])
    expect(await driver.reviewerCandidates?.(TARGET, ' hu ')).toEqual({
      ok: true,
      value: {
        candidates: [
          {
            login: 'hubot',
            name: 'Hu Bot',
            isBot: true,
            id: 'hubot',
            kind: 'user',
            requested: true,
          },
        ],
        truncated: false,
      },
    })
    expect(variablesOf(calls[0])).toMatchObject({ search: 'hu' })
    await driver.setReviewers?.(TARGET, {
      reviewers: [{ id: 'mona', kind: 'user' }],
      requested: false,
    })
    expect(variablesOf(calls[1])).toEqual({
      input: {
        projectPath: 'acme/platform/app',
        iid: '7',
        reviewerUsernames: ['mona'],
        operationMode: 'REMOVE',
      },
    })
  })

  it('refuses a team as a reviewer', async () => {
    const { driver, calls } = gitlab([])
    expect(
      await driver.setReviewers?.(TARGET, {
        reviewers: [{ id: 'core', kind: 'team' }],
        requested: true,
      }),
    ).toMatchObject({
      ok: false,
      code: 'unsupported',
    })
    expect(calls).toHaveLength(0)
  })
})
