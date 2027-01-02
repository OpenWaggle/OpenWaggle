import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import type { SourceSession } from '../source-driver-context'
import {
  HELD_ISSUE_MESSAGE,
  readSourceHostIssues,
  readSourceIssueDetail,
  readSourceRepoIssues,
} from '../tanstack-source-issue-driver-reads'
import {
  commentSourceIssue,
  createSourceIssue,
  setSourceIssueState,
  updateSourceIssue,
} from '../tanstack-source-issue-driver-writes'

const TARGET = {
  tracker: 'tanstack-source',
  host: 'source.tanstack.com',
  owner: 'acme',
  repository: 'widgets',
  number: 5,
} as const

function fakeSourceSession(jsonImpl: (req: { readonly path: string }) => Promise<unknown>) {
  return fromPartial<SourceSession>({
    host: 'source.tanstack.com',
    json: jsonImpl,
  })
}

describe('TanStack Source issue driver', () => {
  it('filters held issues from lists and hides held issue details', async () => {
    const json = vi.fn(async ({ path }) => {
      if (path === '/search/issues') {
        return {
          ok: true as const,
          value: [
            {
              kind: 'issue',
              repo: 'acme/widgets',
              number: 5,
              title: 'Visible issue',
              state: 'open',
              author: 'mona',
              labels: ['bug'],
              updatedAt: 1_700_000_100_000,
            },
          ],
        }
      }
      if (path.endsWith('/issues')) {
        return {
          ok: true as const,
          value: {
            next: null,
            items: [
              {
                number: 5,
                title: 'Visible issue',
                state: 'open',
                author: 'mona',
                assignees: ['alex'],
                labels: ['bug'],
                createdAt: 1_700_000_000_000,
                updatedAt: 1_700_000_100_000,
              },
              {
                number: 7,
                title: 'Other feature',
                state: 'open',
                author: 'other',
                assignees: ['other'],
                labels: ['docs'],
                createdAt: 1_700_000_000_000,
                updatedAt: 1_700_000_100_000,
              },
              {
                number: 6,
                title: 'Held issue',
                state: 'open',
                moderation: 'held',
              },
            ],
          },
        }
      }
      return {
        ok: true as const,
        value: { number: 6, title: 'Held', state: 'open', moderation: 'held' },
      }
    })
    const session = fakeSourceSession(json)

    const list = await readSourceRepoIssues(session, { target: TARGET, state: 'open', limit: 20 })
    expect(list.ok && list.value.items.map((i) => i.number)).toEqual([5, 7])

    const filtered = await readSourceRepoIssues(session, {
      target: TARGET,
      state: 'open',
      limit: 20,
      filters: { labels: ['bug'], author: 'mona', assignee: 'alex', search: 'visible' },
    })
    expect(filtered.ok && filtered.value.items.map((i) => i.number)).toEqual([5])

    const hostList = await readSourceHostIssues(session, {
      target: { tracker: 'tanstack-source', host: 'source.tanstack.com' },
      involvement: 'authored',
      state: 'open',
      limit: 20,
    })
    expect(hostList.ok && hostList.value.items[0]?.url).toBe(
      'https://source.tanstack.com/@acme/widgets/issues/5',
    )

    const held = await readSourceIssueDetail(session, { ...TARGET, number: 6 })
    expect(held).toEqual({ ok: false, code: 'not-found', message: HELD_ISSUE_MESSAGE })
  })

  it('surfaces moderation notices on create, comment, update, and state writes', async () => {
    const json = vi.fn(async ({ path }) => {
      if (path.endsWith('/comments')) {
        return { ok: true as const, value: { moderation: 'held' } }
      }
      return {
        ok: true as const,
        value: {
          number: 9,
          title: 'Moderated issue',
          state: 'closed',
          moderation: 'held',
        },
      }
    })
    const session = fakeSourceSession(json)

    const created = await createSourceIssue(session, TARGET, { title: 'Moderated issue' })
    expect(created.ok && created.notice).toContain('moderation')

    const commented = await commentSourceIssue(session, TARGET, 'Hello')
    expect(commented.ok && commented.notice).toContain('moderation')

    const updated = await updateSourceIssue(session, TARGET, { title: 'Edited title' })
    expect(updated.ok && updated.notice).toContain('moderation')

    const closed = await setSourceIssueState(session, TARGET, { state: 'closed' })
    expect(closed.ok && closed.value?.state).toBe('closed')
    expect(closed.ok && closed.notice).toContain('moderation')
  })
})
