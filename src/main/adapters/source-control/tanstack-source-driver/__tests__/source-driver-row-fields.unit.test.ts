import { describe, expect, it } from 'vitest'
import { createTanstackSourceChangeRequests } from '../tanstack-source-change-requests'
import {
  fakeCredentials,
  fakeSource,
  type FakeReply,
  HOST,
  pathOf,
  REPOSITORY,
  reply,
  T0,
} from './source-fake-server'
import { pullRow } from './source-replies'

/*
 * What a Source list row says, read from the list's own answer (issue #702, prototype C2): the
 * comment count. Rows are as `GET /repos/{owner}/{repo}/pulls` and `/issues` answer live, with
 * invented names. Source's lists say nothing of a request's checks, and `/search/issues` nothing
 * of comments, so neither field is on a row read that way.
 */

function source(replies: FakeReply[]) {
  const server = fakeSource(replies)
  const credentials = fakeCredentials()
  const built = createTanstackSourceChangeRequests({
    fetch: server.fetch,
    credentialFor: credentials.credentialFor,
    onUnauthorized: () => undefined,
    now: () => T0,
  })
  return { ...built, requests: server.requests }
}

/** A row of `GET /issues`, as the list answers it. */
function issueRow(overrides: object = {}) {
  return {
    number: 5,
    githubNumber: 5,
    title: 'Widgets jam',
    state: 'open',
    visibility: 'public',
    moderation: 'visible',
    author: 'mona',
    agent: null,
    labels: ['bug'],
    assignees: [],
    milestone: null,
    projects: [],
    comments: 2,
    createdAt: T0,
    updatedAt: T0 + 60_000,
    closedAt: null,
    new: false,
    type: null,
    ...overrides,
  }
}

const ISSUE_TARGET = {
  tracker: 'tanstack-source',
  host: HOST,
  owner: 'acme',
  repository: 'app',
} as const

describe('TanStack Source list rows', () => {
  it('reads a pull request row’s comment count and leaves its checks counts out', async () => {
    const { driver } = source([reply({ items: [pullRow({ comments: 3 })], next: null })])
    const outcome = await driver.list({
      target: { repository: REPOSITORY },
      state: 'open',
      limit: 5,
    })
    expect(outcome?.ok ? outcome.value.items : outcome).toEqual([
      expect.objectContaining({ number: 7, commentCount: 3, checksState: 'unknown' }),
    ])
    const [row] = outcome?.ok ? outcome.value.items : []
    expect(row === undefined ? null : 'checksCounts' in row).toBe(false)
  })

  it('leaves the comment count out of a row that names none', async () => {
    const { comments: _comments, ...bare } = pullRow()
    const { driver } = source([reply({ items: [bare], next: null })])
    const outcome = await driver.list({
      target: { repository: REPOSITORY },
      state: 'open',
      limit: 5,
    })
    const [row] = outcome?.ok ? outcome.value.items : []
    expect(row === undefined ? null : 'commentCount' in row).toBe(false)
  })

  it('leaves the comment count out of a host-wide search row, which carries none', async () => {
    const { driver } = source([
      reply([
        {
          repo: 'acme/app',
          number: 3,
          kind: 'pull',
          title: 'Add the thing',
          state: 'open',
          author: 'mona',
          labels: [],
          draft: false,
          updatedAt: T0 + 9,
          htmlUrl: `https://${HOST}/@acme/app/pull/3`,
        },
      ]),
      reply([]),
    ])
    const outcome = await driver.listInvolvingViewer?.({
      target: { provider: 'tanstack-source', host: HOST },
      involvement: 'mine',
      state: 'open',
      limit: 5,
    })
    const [row] = outcome?.ok ? outcome.value.items : []
    expect(row).toMatchObject({ number: 3 })
    expect(row === undefined ? null : 'commentCount' in row).toBe(false)
  })

  it('reads an issue row’s comment count from a repository’s paged list and passes the cursor on', async () => {
    const { issueDriver, requests } = source([
      reply({ items: [issueRow(), issueRow({ number: 4, comments: 0 })], next: '499' }),
      reply({ items: [issueRow({ number: 3, comments: 7 })], next: null }),
    ])
    const first = await issueDriver.list({ target: ISSUE_TARGET, state: 'open', limit: 20 })
    expect(first).toMatchObject({
      ok: true,
      value: {
        items: [
          { number: 5, commentCount: 2, labels: [{ name: 'bug' }] },
          { number: 4, commentCount: 0 },
        ],
        nextCursor: '499',
      },
    })
    const second = await issueDriver.list({
      target: ISSUE_TARGET,
      state: 'open',
      limit: 20,
      cursor: '499',
    })
    expect(second).toMatchObject({
      ok: true,
      value: { items: [{ number: 3, commentCount: 7 }], nextCursor: null },
    })
    expect(requests.map(pathOf)).toEqual([
      '/repos/acme/app/issues?state=open',
      '/repos/acme/app/issues?state=open&cursor=499',
    ])
  })

  it('counts no comments for an issue row of the host-wide search, which names none', async () => {
    const { issueDriver } = source([
      reply([
        {
          repo: 'acme/app',
          number: 5,
          kind: 'issue',
          title: 'Widgets jam',
          state: 'open',
          author: 'mona',
          labels: ['bug'],
          draft: false,
          updatedAt: T0 + 9,
          htmlUrl: `https://${HOST}/@acme/app/issues/5`,
        },
      ]),
    ])
    const outcome = await issueDriver.listInvolvingViewer?.({
      target: { tracker: 'tanstack-source', host: HOST },
      involvement: 'authored',
      state: 'open',
      limit: 5,
    })
    expect(outcome).toMatchObject({
      ok: true,
      value: { items: [{ number: 5, commentCount: 0, labels: [{ name: 'bug' }] }] },
    })
  })
})
