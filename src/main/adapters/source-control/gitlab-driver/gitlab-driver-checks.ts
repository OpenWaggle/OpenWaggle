import { Schema, type SchemaType } from '@shared/schema'
import type { ChangeRequestFailure, ChangeRequestTarget } from '@shared/types/change-request-driver'
import {
  type ChangeRequestCheck,
  type ChangeRequestChecks,
  type ChangeRequestChecksState,
  changeRequestChecksState,
} from '@shared/types/change-request-hosted'
import { type GitlabApi, projectSegment } from './gitlab-api-client'
import { mergeRequestNotFound, ok, projectNotFound } from './gitlab-driver-context'
import { jobStatus } from './gitlab-driver-detail'
import { pipelineChecksState } from './gitlab-driver-merge-request'
import {
  absoluteUrl,
  connectionSchema,
  fullPathOf,
  idNumber,
  nodesOf,
} from './gitlab-driver-schemas'
import { httpsLink } from '../change-request-driver-support'

/*
 * A request's checks: its head pipeline as one row, the pipeline's latest CI jobs, and the head
 * commit's statuses that other systems set. GitLab lists each CI job a second time among the
 * commit's statuses, and lists a status another system set among the pipeline's jobs
 * (`pipeline.jobs` resolves to `pipeline.statuses`, and GitLab files an external status under
 * the newest pipeline of its commit, `Ci::CreateCommitStatusService`). So each shows once from
 * the read that knows it: a job's GraphQL id names its class, and a `GenericCommitStatus` there
 * is left to the REST status, with its link and description; a REST status whose id is a CI job
 * already listed is left out. A CI job past the jobs page shows as a status, and the answer says
 * the list is cut. Ids say which is which (`pipeline:<id>`, `job:<id>`, `status:<id>`), so logs
 * and re-runs know what to call. Two calls: one GraphQL read of the pipeline and its jobs, one
 * REST read of the head commit's statuses.
 */

const JOBS_PAGE = 100
const STATUSES_PAGE = 100

const JobSchema = Schema.Struct({
  id: Schema.NullOr(Schema.String),
  name: Schema.NullOr(Schema.String),
  status: Schema.NullOr(Schema.String),
  allowFailure: Schema.Boolean,
  webPath: Schema.NullOr(Schema.String),
  startedAt: Schema.NullOr(Schema.String),
  finishedAt: Schema.NullOr(Schema.String),
  stage: Schema.NullOr(Schema.Struct({ name: Schema.NullOr(Schema.String) })),
})

const PipelineSchema = Schema.Struct({
  id: Schema.String,
  iid: Schema.String,
  status: Schema.String,
  path: Schema.NullOr(Schema.String),
  startedAt: Schema.NullOr(Schema.String),
  finishedAt: Schema.NullOr(Schema.String),
  jobs: Schema.NullOr(
    Schema.Struct({
      pageInfo: Schema.Struct({ hasNextPage: Schema.Boolean }),
      ...connectionSchema(JobSchema).fields,
    }),
  ),
})

const ChecksReply = Schema.Struct({
  project: Schema.NullOr(
    Schema.Struct({
      onlyAllowMergeIfPipelineSucceeds: Schema.NullOr(Schema.Boolean),
      mergeRequest: Schema.NullOr(
        Schema.Struct({
          diffHeadSha: Schema.NullOr(Schema.String),
          headPipeline: Schema.NullOr(PipelineSchema),
        }),
      ),
    }),
  ),
})

const CHECKS_QUERY = `query MergeRequestChecks($fullPath: ID!, $iid: String!) {
  project(fullPath: $fullPath) {
    onlyAllowMergeIfPipelineSucceeds
    mergeRequest(iid: $iid) {
      diffHeadSha
      headPipeline {
        id iid status path startedAt finishedAt
        jobs(retried: false, first: ${JOBS_PAGE}) {
          pageInfo { hasNextPage }
          nodes { id name status allowFailure webPath startedAt finishedAt stage { name } }
        }
      }
    }
  }
}`

const StatusesSchema = Schema.Array(
  Schema.Struct({
    id: Schema.Number,
    name: Schema.String,
    status: Schema.String,
    target_url: Schema.NullOr(Schema.String),
    description: Schema.NullOr(Schema.String),
    started_at: Schema.NullOr(Schema.String),
    finished_at: Schema.NullOr(Schema.String),
    allow_failure: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  }),
)

type GitlabPipeline = SchemaType<typeof PipelineSchema>
type GitlabJob = SchemaType<typeof JobSchema>

/** Optional fields of a row, present only when GitLab gave them. */
function times(startedAt: string | null, finishedAt: string | null) {
  return {
    ...(startedAt === null ? {} : { startedAt }),
    ...(finishedAt === null ? {} : { completedAt: finishedAt }),
  }
}

/**
 * Whether GitLab needs a row to pass: the project's "pipelines must succeed" setting for the
 * pipeline and its jobs, never for a job allowed to fail, and unsaid when the setting is unknown.
 */
function requiredOf(setting: boolean | null, allowFailure = false) {
  if (allowFailure) return { required: false }
  return setting === null ? {} : { required: setting }
}

function pipelineRow(host: string, pipeline: GitlabPipeline, required: boolean | null) {
  const id = idNumber(pipeline.id)
  const row: ChangeRequestCheck = {
    id: `pipeline:${id ?? pipeline.id}`,
    name: `Pipeline #${pipeline.iid}`,
    status: jobStatus(pipeline.status),
    url: absoluteUrl(host, pipeline.path),
    ...requiredOf(required),
    ...times(pipeline.startedAt, pipeline.finishedAt),
    // A pipeline re-runs its failed jobs; its log is its jobs' (gitlab-driver-check-runs.ts).
    hasLog: false,
    rerunnable: true,
  }
  return row
}

/** A status another system set: the REST read lists it with its link and description. */
const EXTERNAL_STATUS_ID = 'gid://gitlab/GenericCommitStatus/'

/**
 * A `trigger:` job, which starts another pipeline and runs no script: GitLab's job log route finds
 * builds only, so it has no log. Its re-run finds any job from 17.0 (`find_job!`).
 */
const BRIDGE_ID = 'gid://gitlab/Ci::Bridge/'

/** The pipeline's CI jobs by number, its external statuses left out. */
function ciJobs(pipeline: GitlabPipeline | null) {
  const jobs = new Map<number, GitlabJob>()
  for (const job of nodesOf(pipeline?.jobs ?? null)) {
    const id = job.id === null ? null : idNumber(job.id)
    if (id !== null && job.id !== null && !job.id.startsWith(EXTERNAL_STATUS_ID)) jobs.set(id, job)
  }
  return jobs
}

function jobRow(host: string, id: number, job: GitlabJob, pipelineRequired: boolean | null) {
  const stage = job.stage?.name ?? null
  const row: ChangeRequestCheck = {
    id: `job:${id}`,
    name: job.name ?? `Job ${id}`,
    status: jobStatus(job.status),
    url: absoluteUrl(host, job.webPath),
    ...requiredOf(pipelineRequired, job.allowFailure),
    ...(job.allowFailure
      ? { description: 'Allowed to fail' }
      : stage === null
        ? {}
        : { description: stage }),
    ...times(job.startedAt, job.finishedAt),
    hasLog: job.id?.startsWith(BRIDGE_ID) !== true,
    rerunnable: true,
  }
  return row
}

const STATUS_SEVERITY: readonly ChangeRequestChecksState[] = [
  'unknown',
  'none',
  'passing',
  'pending',
  'failing',
]

function worse(left: ChangeRequestChecksState, right: ChangeRequestChecksState) {
  return STATUS_SEVERITY.indexOf(right) > STATUS_SEVERITY.indexOf(left) ? right : left
}

/** Statuses the account may not read leave the pipeline's own checks standing. */
function isQuietFailure(failure: ChangeRequestFailure) {
  return failure.code === 'not-found' || failure.code === 'forbidden'
}

async function readStatuses(
  api: GitlabApi,
  target: ChangeRequestTarget,
  sha: string,
  jobIds: ReadonlySet<number>,
) {
  const reply = await api.rest(
    {
      path: `${projectSegment(target.repository)}/repository/commits/${encodeURIComponent(sha)}/statuses`,
      query: { all: false, per_page: STATUSES_PAGE },
    },
    StatusesSchema,
  )
  if (!reply.ok) return isQuietFailure(reply) ? ok({ rows: [], truncated: true }) : reply
  const rows = reply.value
    .filter((status) => !jobIds.has(status.id))
    .map((status) => {
      const row: ChangeRequestCheck = {
        id: `status:${status.id}`,
        name: status.name,
        status: jobStatus(status.status),
        url: httpsLink(status.target_url),
        ...(status.description === null || status.description === ''
          ? {}
          : { description: status.description }),
        ...times(status.started_at, status.finished_at),
        // Another system set it, and keeps its log and re-run.
        hasLog: false,
        rerunnable: false,
      }
      return row
    })
  return ok({ rows, truncated: reply.nextPage !== null })
}

export async function readChecks(api: GitlabApi, target: ChangeRequestTarget) {
  const reply = await api.graphql({
    query: CHECKS_QUERY,
    variables: { fullPath: fullPathOf(target.repository), iid: String(target.number) },
    schema: ChecksReply,
  })
  if (!reply.ok) return reply
  const project = reply.value.project
  if (project === null) return projectNotFound(target.repository)
  if (project.mergeRequest === null) return mergeRequestNotFound(target.repository, target.number)
  const { diffHeadSha, headPipeline } = project.mergeRequest
  const required = project.onlyAllowMergeIfPipelineSucceeds
  const jobs = ciJobs(headPipeline)
  const statuses =
    diffHeadSha === null
      ? ok({ rows: [], truncated: false })
      : await readStatuses(api, target, diffHeadSha, new Set(jobs.keys()))
  if (!statuses.ok) return statuses
  const pipelineRows =
    headPipeline === null
      ? []
      : [
          pipelineRow(api.host, headPipeline, required),
          ...[...jobs].map(([id, job]) => jobRow(api.host, id, job, required)),
        ]
  const external = statuses.value.rows
  const checks: ChangeRequestChecks = {
    headCommit: diffHeadSha,
    state: worse(
      pipelineChecksState(headPipeline?.status ?? null),
      external.length === 0 ? 'none' : changeRequestChecksState(external),
    ),
    checks: [...pipelineRows, ...external],
    ...(headPipeline?.jobs?.pageInfo.hasNextPage === true || statuses.value.truncated
      ? { truncated: true }
      : {}),
  }
  return ok(checks)
}

/** A check id this driver gave out, split into its kind and number. */
export function parseCheckId(id: string) {
  const groups = /^(?<kind>pipeline|job|status):(?<number>\d+)$/u.exec(id)?.groups
  const kind = groups?.kind
  if (kind !== 'pipeline' && kind !== 'job' && kind !== 'status') return null
  return { kind, number: Number(groups?.number) }
}
