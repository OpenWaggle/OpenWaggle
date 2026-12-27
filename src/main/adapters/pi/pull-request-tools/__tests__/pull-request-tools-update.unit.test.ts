import type { ChangeRequestReviewerCandidate } from '@shared/types/change-request-conversation'
import { describe, expect, it, vi } from 'vitest'
import { ok } from '../../../../services/source-control/__tests__/change-request-service-fixtures'
import { parsed, pullRequestToolsHarness, scopeOf } from './pull-request-tools.test-harness'

function candidate(id: string, login: string, kind: 'user' | 'team') {
  const reviewer: ChangeRequestReviewerCandidate = { id, login, kind, requested: false }
  return reviewer
}

/** The host's reviewers: ana, and the core team of acme. */
function hostReviewers() {
  return vi.fn(async (_target: unknown, query: string | null) =>
    ok({
      candidates: [
        candidate('U_ana', 'ana', 'user'),
        candidate('T_core', 'acme/core', 'team'),
      ].filter((each) => query === null || each.login.endsWith(query)),
      truncated: false,
    }),
  )
}

describe('pull_request_update', () => {
  // Regression: the schema offered assignees, and every call that used them was refused.
  it('does not take assignees, and changes nothing when given them', async () => {
    const update = vi.fn(async () => ok(null))
    const { run, tools, authorize } = pullRequestToolsHarness({
      driver: { update },
      capabilities: { edit: true },
    })

    const result = await run('pull_request_update', {
      number: 7,
      title: 'Better',
      assignees: ['ana'],
    })

    expect(JSON.stringify(tools.get('pull_request_update'))).not.toContain('assignee')
    expect(result).toMatchObject({ isError: true, details: { code: 'invalid-target' } })
    expect(result.text).toContain('Invalid pull_request_update arguments')
    expect(authorize).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
  })

  it('answers what it applied when a later change fails', async () => {
    const update = vi.fn(async () => ok(null))
    const setLabels = vi.fn(async () => ({
      ok: false as const,
      code: 'rejected' as const,
      message: 'Label p9 does not exist.',
    }))
    const { run } = pullRequestToolsHarness({
      driver: {
        update,
        setLabels,
        labelCandidates: async () => ok({ candidates: [], truncated: false }),
      },
      capabilities: { edit: true, labels: true },
    })

    const result = await run('pull_request_update', {
      number: 7,
      title: 'Better',
      addLabels: ['p9'],
    })

    expect(result.isError).toBe(false)
    expect(parsed(result)).toEqual({
      request: 'acme/app#7',
      provider: 'github',
      applied: ['fields'],
      failed: 'addLabels',
      error: 'Label p9 does not exist.',
      code: 'rejected',
    })
  })

  it("requests reviewers by the host's ids, a team by its slug", async () => {
    const reviewerCandidates = hostReviewers()
    const setReviewers = vi.fn(async () => ok(null))
    const { run } = pullRequestToolsHarness({
      driver: { reviewerCandidates, setReviewers },
      capabilities: { reviewers: true },
    })

    const result = await run('pull_request_update', {
      number: 7,
      addReviewers: ['ana', 'acme/core'],
    })

    expect(parsed(result)).toMatchObject({ applied: ['addReviewers'] })
    expect(reviewerCandidates).toHaveBeenCalledWith(expect.anything(), 'ana')
    expect(reviewerCandidates).toHaveBeenCalledWith(expect.anything(), 'core')
    expect(setReviewers).toHaveBeenCalledWith(expect.anything(), {
      reviewers: [
        { id: 'U_ana', kind: 'user' },
        { id: 'T_core', kind: 'team' },
      ],
      requested: true,
    })
  })

  it('names a reviewer the host does not know and requests none', async () => {
    const reviewerCandidates = hostReviewers()
    const setReviewers = vi.fn(async () => ok(null))
    const { run } = pullRequestToolsHarness({
      driver: { reviewerCandidates, setReviewers },
      capabilities: { reviewers: true },
    })

    const result = await run('pull_request_update', { number: 7, addReviewers: ['ana', 'bob'] })

    expect(result).toMatchObject({
      isError: true,
      details: { code: 'not-found' },
      text: '"bob" cannot review this request.',
    })
    expect(setReviewers).not.toHaveBeenCalled()
  })

  it.each([
    [true, 'draft'],
    [false, 'ready'],
  ] as const)('draft: %s runs the %s action', async (draft, action) => {
    const { run, driver, authorize } = pullRequestToolsHarness({
      capabilities: { actions: ['merge', 'draft', 'ready'] },
    })

    const result = await run('pull_request_update', { number: 7, draft })

    expect(parsed(result)).toMatchObject({ applied: ['draft'] })
    expect(driver.runAction).toHaveBeenCalledWith(expect.anything(), { action })
    expect(scopeOf(authorize).map((key) => key?.resource)).toEqual(['edit:github.com/acme/app#7'])
  })

  it('reopens under its own grant, apart from the edits', async () => {
    const update = vi.fn(async () => ok(null))
    const { run, driver, authorize } = pullRequestToolsHarness({
      driver: { update },
      capabilities: { edit: true, actions: ['merge', 'reopen'] },
    })

    const result = await run('pull_request_update', { number: 7, title: 'Again', state: 'open' })

    expect(parsed(result)).toMatchObject({ applied: ['fields', 'state'] })
    expect(scopeOf(authorize).map((key) => key?.resource)).toEqual([
      'edit:github.com/acme/app#7',
      'reopen:github.com/acme/app#7',
    ])
    expect(driver.runAction).toHaveBeenCalledWith(expect.anything(), { action: 'reopen' })
  })
})
