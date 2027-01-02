import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import type { GitlabApi } from '../gitlab-api-client'
import { readGitlabIssueDetail } from '../gitlab-issue-driver-reads'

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
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-02T00:00:00Z',
  closed_at: null,
  references: { full: 'acme/widgets#7' },
}

function fakeGitlabApi(rest: (req: { readonly path: string }) => Promise<unknown>) {
  return fromPartial<GitlabApi>({ host: 'gitlab.example.test', rest })
}

describe('GitLab issue detail "Fixed by"', () => {
  const CLOSED_BY_PATH = 'projects/acme%2Fwidgets/issues/7/closed_by'

  function mergeRequest(
    iid: number,
    state: string,
    extra: { readonly draft?: boolean; readonly work_in_progress?: boolean } = {},
  ) {
    return {
      iid,
      title: `Merge request ${iid}`,
      state,
      web_url: `https://gitlab.example.test/acme/widgets/-/merge_requests/${iid}`,
      ...extra,
    }
  }

  function apiWithClosedBy(closedBy: () => unknown) {
    return fakeGitlabApi(async ({ path }) => {
      if (path === CLOSED_BY_PATH) return closedBy()
      return { ok: true as const, value: RAW_ISSUE, nextPage: null, total: null }
    })
  }

  // The issue watch reads the detail every two minutes with `background`: one request, not two.
  it('asks nothing more for a background read, which never shows the link', async () => {
    const closedBy = vi.fn(() => ({ ok: true as const, value: [], nextPage: null, total: null }))
    const api = apiWithClosedBy(closedBy)

    const detail = await readGitlabIssueDetail(api, { ...TARGET, background: true })

    expect(detail.ok).toBe(true)
    expect(closedBy).not.toHaveBeenCalled()
  })

  it('maps the merge request states, drafts included, newest first', async () => {
    const api = apiWithClosedBy(() => ({
      ok: true as const,
      value: [
        mergeRequest(1, 'merged'),
        mergeRequest(2, 'closed'),
        mergeRequest(3, 'locked'),
        mergeRequest(4, 'opened'),
        mergeRequest(5, 'opened', { draft: true }),
        mergeRequest(6, 'opened', { work_in_progress: true }),
        mergeRequest(7, 'merged', { draft: true }),
      ],
      nextPage: null,
      total: null,
    }))
    const detail = await readGitlabIssueDetail(api, TARGET)
    expect(detail.ok && detail.value.fixedBy?.map((entry) => [entry.number, entry.state])).toEqual([
      [7, 'merged'],
      [6, 'draft'],
      [5, 'draft'],
      [4, 'open'],
      [3, 'closed'],
    ])
    expect(detail.ok && detail.value.fixedBy?.[0]).toEqual({
      url: 'https://gitlab.example.test/acme/widgets/-/merge_requests/7',
      number: 7,
      title: 'Merge request 7',
      state: 'merged',
    })
  })

  it('keeps at most five', async () => {
    const api = apiWithClosedBy(() => ({
      ok: true as const,
      value: [1, 2, 3, 4, 5, 6, 7, 8].map((iid) => mergeRequest(iid, 'opened')),
      nextPage: null,
      total: null,
    }))
    const detail = await readGitlabIssueDetail(api, TARGET)
    expect(detail.ok && detail.value.fixedBy).toHaveLength(5)
  })

  it('leaves fixedBy out when nothing references the issue', async () => {
    const api = apiWithClosedBy(() => ({
      ok: true as const,
      value: [],
      nextPage: null,
      total: null,
    }))
    const detail = await readGitlabIssueDetail(api, TARGET)
    expect(detail.ok).toBe(true)
    expect(detail.ok && Object.hasOwn(detail.value, 'fixedBy')).toBe(false)
  })

  it('leaves fixedBy out, and still answers the detail, when the read fails', async () => {
    const api = apiWithClosedBy(() => ({
      ok: false as const,
      code: 'not-found' as const,
      message: 'unsupported',
    }))
    const detail = await readGitlabIssueDetail(api, TARGET)
    expect(detail.ok && detail.value.body).toBe('Body text')
    expect(detail.ok && Object.hasOwn(detail.value, 'fixedBy')).toBe(false)
  })
})
