import { describe, expect, it } from 'vitest'
import { HOST, pathOf, refusal, reply, T0, TARGET } from './source-fake-server'
import { sourceDriver, VISIBLE } from './source-replies'

/* Cut down from a live `GET /issues/{n}` and `GET /pulls/{n}/comments` of a merged request. */

const PAGE = `https://${HOST}/@acme/app/pull/7`

function comment(id: number, overrides: object = {}) {
  return {
    id,
    comment: `Comment ${id}`,
    author: 'mona',
    agent: null,
    by: 'mona',
    moderation: 'visible',
    at: T0 + id,
    updatedAt: T0 + id,
    review: null,
    ...overrides,
  }
}

function event(name: string, at: number, overrides: object = {}) {
  return { event: name, actor: 'mona', agent: null, by: 'mona', at, ...overrides }
}

const LINE_COMMENT = comment(31, {
  review: null,
  path: 'src/thing.ts',
  side: 'new',
  line: 4,
  startLine: null,
  commitId: 'c0ffee',
  outdated: true,
  resolved: true,
  reviewId: 30,
})

const THREAD = {
  id: 31,
  htmlUrl: `${PAGE}#comment-31`,
  path: 'src/thing.ts',
  side: 'new',
  line: 4,
  startLine: null,
  commitId: 'c0ffee',
  diffHunk: '@@ -1,3 +1,4 @@\n+added',
  outdated: true,
  resolved: true,
  resolvedBy: 'mona',
  reviewId: 30,
  comments: [
    {
      id: 31,
      comment: 'Why here?',
      author: 'hubot',
      moderation: 'visible',
      at: T0 + 31,
      updatedAt: T0 + 31,
    },
    {
      id: 33,
      comment: 'Moved it.',
      author: 'mona',
      moderation: 'visible',
      at: T0 + 33,
      updatedAt: T0 + 40,
    },
  ],
}

describe('TanStack Source activity', () => {
  it('splits the timeline into conversation, reviews and events, and reads threads', async () => {
    const { driver, requests } = sourceDriver([
      VISIBLE,
      reply({
        number: 7,
        kind: 'pull',
        timeline: [
          event('moderated', T0),
          comment(20, { updatedAt: T0 + 99 }),
          event('labeled', T0 + 21, { labels: ['bug'] }),
          comment(30, { comment: '', review: 'changes_requested', author: 'hubot' }),
          LINE_COMMENT,
          comment(33, { replyTo: 31 }),
          event('head_updated', T0 + 40),
          event('merged', T0 + 50),
        ],
        next: null,
      }),
      reply([THREAD]),
    ])

    const outcome = await driver.activity?.(TARGET)

    expect(requests.map(pathOf)).toEqual([
      '/repos/acme/app/pulls/7',
      '/repos/acme/app/issues/7',
      '/repos/acme/app/pulls/7/comments',
    ])
    expect(outcome?.ok).toBe(true)
    if (outcome?.ok !== true) return
    expect(outcome.value.conversation).toEqual([
      {
        id: '20',
        kind: 'comment',
        author: { login: 'mona' },
        body: 'Comment 20',
        createdAt: new Date(T0 + 20).toISOString(),
        editedAt: new Date(T0 + 99).toISOString(),
        url: `${PAGE}#comment-20`,
      },
      expect.objectContaining({
        id: '30',
        kind: 'review',
        reviewVerdict: 'request-changes',
        editedAt: null,
      }),
    ])
    expect(outcome.value.reviewThreads).toEqual([
      {
        id: '31',
        path: 'src/thing.ts',
        line: 4,
        side: 'right',
        resolved: true,
        outdated: true,
        comments: [
          expect.objectContaining({ id: '31', kind: 'review-comment', url: `${PAGE}#comment-31` }),
          expect.objectContaining({ id: '33', body: 'Moved it.', url: `${PAGE}#comment-33` }),
        ],
      },
    ])
    expect(outcome.value.timeline.map((entry) => [entry.kind, entry.text])).toEqual([
      ['labeled', 'Added bug.'],
      ['committed', null],
      ['merged', null],
    ])
    expect(outcome.value.truncated).toBe(false)
  })

  it('pages the timeline through next, keeps each id once and says when it stopped early', async () => {
    const page = (index: number) =>
      reply({ timeline: [comment(index + 1), comment(1)], next: `p${index + 1}` })
    // The first timeline page and the threads go out together; the later pages follow.
    const { driver, requests } = sourceDriver([
      VISIBLE,
      page(0),
      reply([]),
      page(1),
      page(2),
      page(3),
      page(4),
    ])

    const outcome = await driver.activity?.(TARGET)

    expect(outcome?.ok && outcome.value.conversation.map((entry) => entry.id)).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
    ])
    expect(outcome?.ok && outcome.value.truncated).toBe(true)
    expect(pathOf(requests[3])).toBe('/repos/acme/app/issues/7?cursor=p1')
  })

  it('fails when the threads cannot be read', async () => {
    const { driver } = sourceDriver([
      VISIBLE,
      reply({ timeline: [], next: null }),
      refusal(403, 'No'),
    ])

    expect(await driver.activity?.(TARGET)).toMatchObject({ ok: false, code: 'forbidden' })
  })
})
