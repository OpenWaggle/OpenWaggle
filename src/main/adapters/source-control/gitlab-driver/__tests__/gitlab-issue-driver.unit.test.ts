import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import type { GitlabApi } from '../gitlab-api-client'
import {
  readGitlabHostIssues,
  readGitlabIssueComments,
  readGitlabIssueDetail,
  readGitlabIssueTemplates,
  readGitlabRepoIssues,
} from '../gitlab-issue-driver-reads'
import {
  createGitlabIssue,
  setGitlabIssueReaction,
  setGitlabIssueState,
} from '../gitlab-issue-driver-writes'

const TARGET = {
  tracker: 'gitlab',
  host: 'gitlab.example.test',
  owner: 'acme',
  repository: 'widgets',
  number: 7,
} as const

const RAW_ISSUE = {
  iid: 7,
  title: 'Support self-managed issues',
  description: 'Body text',
  state: 'opened',
  web_url: 'https://gitlab.example.test/acme/widgets/-/issues/7',
  author: { username: 'mona', name: 'Mona', avatar_url: null },
  assignees: [{ username: 'mona', name: 'Mona', avatar_url: null }],
  labels: ['backend'],
  user_notes_count: 2,
  discussion_locked: false,
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-02T00:00:00Z',
  closed_at: null,
  references: { full: 'acme/widgets#7' },
}

function fakeGitlabApi(
  restImpl: (req: {
    readonly path: string
    readonly method?: string
    readonly query?: Readonly<Record<string, string | number | boolean | undefined>>
  }) => Promise<unknown>,
  graphqlImpl?: () => Promise<unknown>,
) {
  return fromPartial<GitlabApi>({
    host: 'gitlab.example.test',
    rest: restImpl,
    graphql: graphqlImpl ?? vi.fn(async () => ({ ok: false, code: 'unknown', message: 'unused' })),
  })
}

describe('GitLab issue driver', () => {
  it('reads repo issues, host issues, detail, comments, and templates', async () => {
    const rest = vi.fn(async ({ path }) => {
      if (path === 'issues' || path.endsWith('/issues')) {
        return { ok: true as const, value: [RAW_ISSUE], nextPage: '2', total: 1 }
      }
      if (path.endsWith('/issues/7')) {
        return { ok: true as const, value: RAW_ISSUE, nextPage: null, total: null }
      }
      if (path.endsWith('/notes')) {
        return {
          ok: true as const,
          value: [
            {
              id: 101,
              body: 'System change',
              system: true,
              author: { username: 'mona', name: 'Mona', avatar_url: null },
              created_at: '2026-12-02T00:00:00Z',
              updated_at: '2026-12-02T00:00:00Z',
            },
            {
              id: 102,
              body: 'Human comment',
              system: false,
              author: { username: 'mona', name: 'Mona', avatar_url: null },
              created_at: '2026-12-02T01:00:00Z',
              updated_at: '2026-12-02T01:00:00Z',
            },
          ],
          nextPage: null,
          total: 1,
        }
      }
      if (path.endsWith('/closed_by')) {
        return { ok: true as const, value: [], nextPage: null, total: null }
      }
      if (path.endsWith('/templates/issues')) {
        return {
          ok: true as const,
          value: [{ key: 'bug', name: 'Bug' }],
          nextPage: null,
          total: null,
        }
      }
      return {
        ok: true as const,
        value: { name: 'Bug', content: '## Steps' },
        nextPage: null,
        total: null,
      }
    })

    const api = fakeGitlabApi(rest)
    const repoList = await readGitlabRepoIssues(api, { target: TARGET, state: 'open', limit: 10 })
    expect(repoList.ok && repoList.value.items[0]?.repository).toBe('acme/widgets')
    expect(repoList.ok && repoList.value.nextCursor).toBe('2')

    const hostList = await readGitlabHostIssues(api, {
      target: { tracker: 'gitlab', host: 'gitlab.example.test' },
      involvement: 'assigned',
      state: 'open',
      limit: 10,
    })
    expect(hostList.ok && hostList.value.items[0]?.number).toBe(7)

    const detail = await readGitlabIssueDetail(api, TARGET)
    expect(detail.ok && detail.value.body).toBe('Body text')

    const comments = await readGitlabIssueComments(api, TARGET, null)
    expect(comments.ok && comments.value.items).toHaveLength(1)
    expect(comments.ok && comments.value.items[0]?.body).toBe('Human comment')

    const templates = await readGitlabIssueTemplates(api, TARGET)
    expect(templates.ok && templates.value.templates[0]?.body).toBe('## Steps')
  })

  it('creates and closes issues on self-managed GitLab', async () => {
    const rest = vi.fn(async ({ method }) => ({
      ok: true as const,
      value: { ...RAW_ISSUE, state: method === 'PUT' ? 'closed' : 'opened' },
      nextPage: null,
      total: null,
    }))
    const api = fakeGitlabApi(rest)

    const created = await createGitlabIssue(api, TARGET, { title: 'New GL issue' })
    expect(created.ok && created.value.state).toBe('open')

    const closed = await setGitlabIssueState(api, TARGET, { state: 'closed' })
    expect(closed.ok && closed.value?.state).toBe('closed')
  })

  it('removes only the signed-in viewer award emoji and leaves other users intact', async () => {
    const rest = vi.fn(async ({ method }: { readonly path: string; readonly method?: string }) => {
      if (method === 'DELETE') {
        return { ok: true as const, value: null, nextPage: null, total: null }
      }
      return {
        ok: true as const,
        value: [
          { id: 10, name: 'thumbsup', user: { username: 'teammate' } },
          { id: 11, name: 'thumbsup', user: { username: 'Mona' } },
        ],
        nextPage: null,
        total: null,
      }
    })
    const graphql = vi.fn(async () => ({
      ok: true as const,
      value: { currentUser: { username: 'mona', name: 'Mona' } },
    }))
    const api = fakeGitlabApi(rest, graphql)

    const removed = await setGitlabIssueReaction(api, TARGET, {
      content: 'thumbs-up',
      reacted: false,
    })
    expect(removed.ok).toBe(true)
    expect(rest).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'DELETE',
        path: 'projects/acme%2Fwidgets/issues/7/award_emoji/11',
      }),
      expect.anything(),
    )
    expect(rest).not.toHaveBeenCalledWith(
      expect.objectContaining({ path: expect.stringContaining('/10') }),
      expect.anything(),
    )
  })

  it('merges created_by_me and assigned_to_me instead of sending scope=all on host issue lists', async () => {
    const scopesSeen: unknown[] = []
    const rest = vi.fn(async ({ query }) => {
      const scope = query?.scope
      scopesSeen.push(scope)
      if (scope === 'created_by_me') {
        return {
          ok: true as const,
          value: [
            RAW_ISSUE,
            { ...RAW_ISSUE, iid: 8, title: 'Authored newer', updated_at: '2026-12-03T00:00:00Z' },
          ],
          nextPage: null,
          total: 2,
        }
      }
      return {
        ok: true as const,
        value: [
          RAW_ISSUE,
          { ...RAW_ISSUE, iid: 9, title: 'Assigned newest', updated_at: '2026-12-04T00:00:00Z' },
        ],
        nextPage: null,
        total: 2,
      }
    })
    const api = fakeGitlabApi(rest)

    const involved = await readGitlabHostIssues(api, {
      target: { tracker: 'gitlab', host: 'gitlab.example.test' },
      involvement: 'involved',
      state: 'open',
      limit: 10,
    })
    expect(involved.ok && involved.value.items.map((item) => item.number)).toEqual([9, 8, 7])
    expect(scopesSeen).toEqual(['created_by_me', 'assigned_to_me'])
    expect(scopesSeen).not.toContain('all')

    const mentioned = await readGitlabHostIssues(api, {
      target: { tracker: 'gitlab', host: 'gitlab.example.test' },
      involvement: 'mentioned',
      state: 'open',
      limit: 10,
    })
    expect(mentioned).toMatchObject({ ok: false, code: 'unsupported' })
  })
  it('carries one /-/issues/N address for every web_url shape of a nested group', async () => {
    const shapes = [
      ['/acme/platform/widgets/-/issues/7', undefined],
      ['/acme/platform/widgets/-/work_items/7', undefined],
      ['/acme/platform/widgets/-/issues/incident/7', undefined],
      // Without `references`, the repository comes from the address itself.
      ['/acme/platform/widgets/-/work_items/7', { full: undefined }],
    ] as const
    for (const [path, references] of shapes) {
      const raw = {
        ...RAW_ISSUE,
        web_url: `https://gitlab.example.test${path}`,
        references: references ?? { full: 'acme/platform/widgets#7' },
      }
      const api = fakeGitlabApi(async () => ({
        ok: true as const,
        value: [raw],
        nextPage: null,
        total: 1,
      }))
      const list = await readGitlabRepoIssues(api, { target: TARGET, state: 'open', limit: 10 })
      expect(list.ok && list.value.items[0], path).toMatchObject({
        repository: 'acme/platform/widgets',
        number: 7,
        url: 'https://gitlab.example.test/acme/platform/widgets/-/issues/7',
      })
    }
  })
})
