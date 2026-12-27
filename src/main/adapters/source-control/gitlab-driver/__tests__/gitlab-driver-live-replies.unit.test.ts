import { describe, expect, it } from 'vitest'
import { createGitlabChangeRequests } from '../gitlab-change-request-driver'
import { fakeGlab, type GlabReply, methodOf, pathOf } from './gitlab-driver-fixtures'
import {
  LIVE_ACTIVITY,
  LIVE_CHECKS,
  LIVE_DIFFS,
  LIVE_NOT_ALLOWED,
  LIVE_NOT_RETRYABLE,
  LIVE_REST_REQUEST,
  LIVE_RETRIED,
  LIVE_STATUSES,
  LIVE_PROJECT,
  LIVE_TARGET,
  liveDetailNode,
  liveMergeRequest,
  liveSummaryNode,
} from './gitlab-live-replies'

/* Faults a private project on a self-managed GitLab 19.6 showed, against its recorded replies. */

function gitlab(replies: readonly GlabReply[]) {
  const fake = fakeGlab(replies)
  return { ...fake, driver: createGitlabChangeRequests({ glab: fake.glab }).driver }
}

describe('GitLab 19.6 Free, recorded', () => {
  it('reviewDecisionOf reads a request no rule asks to approve as needing no review', async () => {
    // Without the approval rules feature `approved` is "someone approved" (Approvable#approved?).
    const { driver } = gitlab([liveMergeRequest(liveSummaryNode())])
    expect(await driver.summary(LIVE_TARGET)).toMatchObject({
      ok: true,
      value: { reviewDecision: 'none', mergeability: 'mergeable' },
    })
  })

  it('reviewDecisionOf reads a merge that waits for approvals as needing a review', async () => {
    const node = liveSummaryNode({ detailedMergeStatus: 'NOT_APPROVED' })
    const { driver } = gitlab([liveMergeRequest(node)])
    expect(await driver.summary(LIVE_TARGET)).toMatchObject({
      ok: true,
      value: { reviewDecision: 'review-required', mergeability: 'blocked' },
    })
  })

  it('reviewDecisionOf reads an approval as approved once someone gave one', async () => {
    const node = liveSummaryNode({ approved: true, approvedBy: { nodes: [{ username: 'mona' }] } })
    const { driver } = gitlab([liveMergeRequest(node)])
    expect(await driver.summary(LIVE_TARGET)).toMatchObject({
      ok: true,
      value: { reviewDecision: 'approved' },
    })
  })

  it('readStatuses leaves out the head pipeline jobs that GitLab also lists as commit statuses', async () => {
    const { driver } = gitlab([LIVE_CHECKS, LIVE_STATUSES])
    const checks = await driver.checks?.(LIVE_TARGET)
    expect(checks?.ok === true ? checks.value.checks.map((check) => check.id) : checks).toEqual([
      'pipeline:900',
      'job:903',
      'job:902',
      'job:901',
    ])
  })

  it('gitlabStatusFailure gives GitLab its own reason for a 403 and no account hint', async () => {
    const { driver } = gitlab([LIVE_RETRIED, LIVE_NOT_RETRYABLE])
    expect(await driver.rerunChecks?.(LIVE_TARGET, { checkIds: ['job:903', 'job:902'] })).toEqual({
      ok: true,
      value: [
        { checkId: 'job:903', rerun: true, detail: null },
        { checkId: 'job:902', rerun: false, detail: '403 Forbidden - Job is not retryable' },
      ],
    })
  })

  it('startMergeCheck asks the REST read that starts the check GitLab left unchecked', async () => {
    const { driver, calls } = gitlab([liveMergeRequest(liveDetailNode()), LIVE_REST_REQUEST])
    expect(await driver.detail(LIVE_TARGET)).toMatchObject({
      ok: true,
      value: { mergeability: 'unknown' },
    })
    expect(calls.map((call) => `${methodOf(call)} ${pathOf(call)}`)).toEqual([
      'POST graphql',
      `GET ${LIVE_PROJECT}/merge_requests/6`,
    ])
  })

  it('readDetail asks nothing more once GitLab has checked the request', async () => {
    const { driver, calls } = gitlab([
      liveMergeRequest(liveDetailNode({ detailedMergeStatus: 'MERGEABLE' })),
    ])
    expect(await driver.detail(LIVE_TARGET)).toMatchObject({ ok: true })
    expect(calls).toHaveLength(1)
  })

  it('refusalOf says what a bare 405 to a merge means', async () => {
    const head = '1a2b3c4d5e6f1a2b3c4d5e6f1a2b3c4d5e6f1a2b'
    const flag = { squash: false, squashOnMerge: false, diffHeadSha: head, squashReadOnly: false }
    const { driver } = gitlab([liveMergeRequest(flag), LIVE_NOT_ALLOWED])
    expect(
      await driver.runAction?.(LIVE_TARGET, {
        action: 'merge',
        method: 'merge',
        expectedHeadCommit: head,
      }),
    ).toEqual({
      ok: false,
      code: 'rejected',
      message:
        'GitLab cannot merge this merge request now (405 Method Not Allowed). Read it again to see what blocks the merge.',
    })
  })

  it('toPatch withholds the line GitLab gives for a binary file, so it shows as binary', async () => {
    const { driver } = gitlab([LIVE_DIFFS, LIVE_DIFFS])
    expect(await driver.filePatch?.(LIVE_TARGET, { path: 'assets/pixel.png' })).toEqual({
      ok: true,
      value: { path: 'assets/pixel.png', patch: '', truncated: true },
    })
    expect(await driver.filePatch?.(LIVE_TARGET, { path: 'docs/guide.md' })).toMatchObject({
      ok: true,
      value: { patch: expect.stringContaining('+A guide now.'), truncated: false },
    })
  })

  it('systemLine drops the Markdown marks of a system note GitLab writes in Markdown', async () => {
    const { driver } = gitlab([LIVE_ACTIVITY])
    const activity = await driver.activity?.(LIVE_TARGET)
    expect(activity?.ok === true ? activity.value.timeline.map((entry) => entry.text) : []).toEqual(
      ['marked this merge request as ready', 'changed target branch from main to feature/next'],
    )
  })
})
