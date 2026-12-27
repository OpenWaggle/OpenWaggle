import { describe, expect, it } from 'vitest'
import { createGitlabChangeRequests } from '../gitlab-change-request-driver'
import { fakeGlab, type GlabReply } from './gitlab-driver-fixtures'
import { LIVE_TARGET } from './gitlab-live-replies'
import {
  LIVE_CHECKS_WITH_BRIDGE,
  LIVE_STATUSES_WITH_BRIDGE,
  LIVE_CHECKS_EXTERNAL_ONLY,
  LIVE_CHECKS_WITH_EXTERNAL,
  LIVE_STATUSES_EXTERNAL_ONLY,
  LIVE_STATUSES_WITH_EXTERNAL,
} from './gitlab-live-statuses'

/* A status another system set, against the replies GitLab 19.6 gave for one. */

function checksOf(replies: readonly GlabReply[]) {
  const { glab } = fakeGlab(replies)
  return createGitlabChangeRequests({ glab })
    .driver.checks?.(LIVE_TARGET)
    .then((checks) => (checks.ok ? checks.value.checks : checks))
}

const EXTERNAL_ROW = {
  name: 'external-review',
  status: 'passed',
  description: 'Reviewed outside GitLab',
  completedAt: '2027-01-04T09:11:23.973Z',
  hasLog: false,
  rerunnable: false,
}

describe('statuses and trigger jobs on GitLab 19.6, recorded', () => {
  // gitlab-driver-checks.ts ciJobs: `!job.id.startsWith(EXTERNAL_STATUS_ID)`.
  it('shows a status on the head pipeline once, from REST with its link, and the CI job once', async () => {
    expect(await checksOf([LIVE_CHECKS_WITH_EXTERNAL, LIVE_STATUSES_WITH_EXTERNAL])).toEqual([
      expect.objectContaining({ id: 'pipeline:940' }),
      expect.objectContaining({ id: 'job:2081', name: 'pass', hasLog: true, rerunnable: true }),
      { id: 'status:2093', url: 'https://example.test/reviews/31', ...EXTERNAL_ROW },
    ])
  })

  // gitlab-driver-checks.ts readStatuses: `.filter((status) => !jobIds.has(status.id))`.
  it('shows the status of a commit with no CI from REST, beside the pipeline GitLab made for it', async () => {
    expect(await checksOf([LIVE_CHECKS_EXTERNAL_ONLY, LIVE_STATUSES_EXTERNAL_ONLY])).toEqual([
      expect.objectContaining({ id: 'pipeline:947' }),
      { id: 'status:2094', url: 'https://example.test/reviews/32', ...EXTERNAL_ROW },
    ])
  })

  // gitlab-driver-checks.ts jobRow: `hasLog: job.id?.startsWith(BRIDGE_ID) !== true`.
  it('shows a trigger job once with no log, since GitLab finds no log for a bridge', async () => {
    expect(await checksOf([LIVE_CHECKS_WITH_BRIDGE, LIVE_STATUSES_WITH_BRIDGE])).toEqual([
      expect.objectContaining({ id: 'pipeline:948' }),
      expect.objectContaining({ id: 'job:2096', name: 'bridge', hasLog: false, rerunnable: true }),
      expect.objectContaining({ id: 'job:2095', name: 'pass', hasLog: true, rerunnable: true }),
    ])
  })
})
