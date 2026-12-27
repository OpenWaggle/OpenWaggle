import { liveAnswer } from './gitlab-live-replies'

/*
 * A status another system set (`POST projects/:id/statuses/:sha` with a name, a link and a
 * description), recorded from a private project on a self-managed GitLab 19.6 (Free) and rewritten
 * as `gitlab-live-replies.ts` says, its times moved to January 2027. GitLab files it under the
 * newest pipeline of its commit, so the jobs query lists it as a `GenericCommitStatus` of stage
 * `external`, beside the CI jobs, and the commit's statuses list it with the head pipeline's id.
 */

const HEAD_SHA = '2b3c4d5e6f702b3c4d5e6f702b3c4d5e6f702b3c'
const ALONE_SHA = '3c4d5e6f70813c4d5e6f70813c4d5e6f70813c4d'

const external = (id: number) => ({
  id: `gid://gitlab/GenericCommitStatus/${id}`,
  name: 'external-review',
  status: 'SUCCESS',
  allowFailure: false,
  webPath: `/acme/tools/widgets/-/jobs/${id}`,
  startedAt: null,
  finishedAt: '2027-01-04T09:11:23Z',
  stage: { name: 'external' },
})

function checksOf(sha: string, pipeline: number, nodes: readonly unknown[]) {
  return liveAnswer(200, {
    data: {
      project: {
        onlyAllowMergeIfPipelineSucceeds: false,
        mergeRequest: {
          diffHeadSha: sha,
          headPipeline: {
            id: `gid://gitlab/Ci::Pipeline/${pipeline}`,
            iid: '13',
            status: 'SUCCESS',
            path: `/acme/tools/widgets/-/pipelines/${pipeline}`,
            startedAt: '2027-01-04T07:51:28Z',
            finishedAt: '2027-01-04T09:11:23Z',
            jobs: { pageInfo: { hasNextPage: false }, nodes },
          },
        },
      },
    },
  })
}

function restStatus(id: number, sha: string, pipeline: number, fields: object = {}) {
  return {
    id,
    sha,
    ref: 'feature/count',
    status: 'success',
    name: 'pass',
    target_url: null,
    description: null,
    created_at: '2027-01-04T07:51:20.000Z',
    started_at: '2027-01-04T07:51:28.785Z',
    finished_at: '2027-01-04T07:51:35.101Z',
    allow_failure: false,
    coverage: null,
    pipeline_id: pipeline,
    author: { id: 7, username: 'mona', name: 'Mona Lisa', state: 'active' },
    ...fields,
  }
}

const EXTERNAL_FIELDS = {
  name: 'external-review',
  target_url: 'https://example.test/reviews/31',
  description: 'Reviewed outside GitLab',
  started_at: null,
  finished_at: '2027-01-04T09:11:23.973Z',
}

/** A head pipeline with one CI job and one external status. */
export const LIVE_CHECKS_WITH_EXTERNAL = checksOf(HEAD_SHA, 940, [
  external(2093),
  {
    id: 'gid://gitlab/Ci::Build/2081',
    name: 'pass',
    status: 'SUCCESS',
    allowFailure: false,
    webPath: '/acme/tools/widgets/-/jobs/2081',
    startedAt: '2027-01-04T07:51:28Z',
    finishedAt: '2027-01-04T07:51:35Z',
    stage: { name: 'test' },
  },
])

/** The same commit's statuses: the CI job again, and the external status with its link. */
export const LIVE_STATUSES_WITH_EXTERNAL = liveAnswer(200, [
  restStatus(2081, HEAD_SHA, 940),
  restStatus(2093, HEAD_SHA, 940, EXTERNAL_FIELDS),
])

/** A commit with no CI: GitLab made an `external` pipeline to hold the status. */
export const LIVE_CHECKS_EXTERNAL_ONLY = checksOf(ALONE_SHA, 947, [external(2094)])

export const LIVE_STATUSES_EXTERNAL_ONLY = liveAnswer(200, [
  restStatus(2094, ALONE_SHA, 947, {
    ...EXTERNAL_FIELDS,
    ref: 'docs/typos',
    target_url: 'https://example.test/reviews/32',
  }),
])

const BRIDGE_SHA = '4d5e6f7081924d5e6f7081924d5e6f7081924d5e'

/**
 * A head pipeline with a `trigger:` job that starts a child pipeline: GitLab lists it as a
 * `Ci::Bridge` with no `webPath`, and its job log route answers 404 for it.
 */
export const LIVE_CHECKS_WITH_BRIDGE = checksOf(BRIDGE_SHA, 948, [
  {
    id: 'gid://gitlab/Ci::Bridge/2096',
    name: 'bridge',
    status: 'SUCCESS',
    allowFailure: false,
    webPath: null,
    startedAt: '2027-01-04T10:26:11Z',
    finishedAt: '2027-01-04T10:26:11Z',
    stage: { name: 'test' },
  },
  {
    id: 'gid://gitlab/Ci::Build/2095',
    name: 'pass',
    status: 'SUCCESS',
    allowFailure: false,
    webPath: '/acme/tools/widgets/-/jobs/2095',
    startedAt: '2027-01-04T10:26:13Z',
    finishedAt: '2027-01-04T10:26:19Z',
    stage: { name: 'test' },
  },
])

export const LIVE_STATUSES_WITH_BRIDGE = liveAnswer(200, [
  restStatus(2095, BRIDGE_SHA, 948, { ref: 'feature/child' }),
  restStatus(2096, BRIDGE_SHA, 948, { ref: 'feature/child', name: 'bridge' }),
])
