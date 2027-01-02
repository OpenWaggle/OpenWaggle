import { describe, expect, it } from 'vitest'
import { createGitlabChangeRequests } from '../gitlab-change-request-driver'
import { mapGitlabIssueSummary } from '../gitlab-issue-driver-mappers'
import {
  fakeGlab,
  type GlabReply,
  mergeRequestData,
  queryOf,
  summaryNode,
  TARGET,
} from './gitlab-driver-fixtures'

/*
 * What a GitLab list row says in the list's own request (issue #702, prototype C2): the comment
 * count, `userNotesCount` of a merge request and `user_notes_count` of an issue. A merge request's
 * list gives no checks counts: a pipeline's job counts are later GitLab's and a connection per row.
 */

function gitlab(replies: readonly GlabReply[]) {
  const fake = fakeGlab(replies)
  return { ...fake, driver: createGitlabChangeRequests({ glab: fake.glab }).driver }
}

describe('GitLab list row fields', () => {
  it('reads the comment count with the row, and gives no checks counts', async () => {
    const { driver, calls } = gitlab([
      mergeRequestData(summaryNode({ userNotesCount: 0, headPipeline: { status: 'RUNNING' } })),
      mergeRequestData(summaryNode({ userNotesCount: null })),
    ])
    const counted = await driver.summary(TARGET)
    expect(counted).toMatchObject({ ok: true, value: { commentCount: 0, checksState: 'pending' } })
    expect(counted.ok ? 'checksCounts' in counted.value : null).toBe(false)
    expect(queryOf(calls[0])).toContain('userNotesCount')
    const unsaid = await driver.summary(TARGET)
    expect(unsaid.ok ? 'commentCount' in unsaid.value : null).toBe(false)
  })

  it('reads an issue row’s comment count from the REST row, and 0 when it names none', () => {
    const raw = {
      iid: 7,
      title: 'Support self-managed issues',
      state: 'opened',
      web_url: 'https://gitlab.example.test/acme/widgets/-/issues/7',
      labels: ['backend'],
      user_notes_count: 2,
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-02T00:00:00Z',
      references: { full: 'acme/widgets#7' },
    }
    expect(mapGitlabIssueSummary('gitlab.example.test', 'acme/widgets', raw).commentCount).toBe(2)
    const { user_notes_count: _count, ...bare } = raw
    expect(mapGitlabIssueSummary('gitlab.example.test', 'acme/widgets', bare).commentCount).toBe(0)
  })
})
