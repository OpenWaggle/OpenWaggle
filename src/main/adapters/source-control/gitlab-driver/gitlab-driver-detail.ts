import { Schema, type SchemaType } from '@shared/schema'
import type {
  ChangeRequestCheckStatus,
  ChangeRequestMergeAvailability,
  ChangeRequestMergeMethod,
  SourceControlRepositoryIdentity,
  VcsChangeRequestFile,
} from '@shared/types/change-request'
import type { ChangeRequestDetail } from '@shared/types/change-request-hosted'
import { SUMMARY, SummarySchema, toSummary } from './gitlab-driver-merge-request'
import { absoluteUrl, connectionSchema, nodesOf, toActor } from './gitlab-driver-schemas'

/* One merge request as the inspector and the page's header show it. */

/** At most this many changed files and pipeline jobs ride in a detail; the Code tab pages the rest. */
const DETAIL_ITEMS = 100

export const DETAIL = `${SUMMARY}
  id description sourceProjectId targetProjectId sourceProject { fullPath }
  squashOnMerge squashReadOnly autoMergeEnabled divergedFromTargetBranch
  userNotesCount resolvableDiscussionsCount resolvedDiscussionsCount
  diffRefs { baseSha }
  diffStatsSummary { additions deletions fileCount }
  diffStats { path additions deletions }
  userPermissions { canMerge }
  headPipeline { status jobs(retried: false, first: ${DETAIL_ITEMS}) { nodes { name status webPath } } }`

const JobSchema = Schema.Struct({
  name: Schema.NullOr(Schema.String),
  status: Schema.NullOr(Schema.String),
  webPath: Schema.NullOr(Schema.String),
})

export const DetailSchema = Schema.Struct({
  ...SummarySchema.fields,
  id: Schema.String,
  description: Schema.NullOr(Schema.String),
  sourceProjectId: Schema.NullOr(Schema.Number),
  // Null when the fork is deleted or hidden from the account.
  sourceProject: Schema.NullOr(Schema.Struct({ fullPath: Schema.String })),
  targetProjectId: Schema.Number,
  squashOnMerge: Schema.Boolean,
  squashReadOnly: Schema.Boolean,
  autoMergeEnabled: Schema.Boolean,
  divergedFromTargetBranch: Schema.Boolean,
  userNotesCount: Schema.NullOr(Schema.Number),
  resolvableDiscussionsCount: Schema.NullOr(Schema.Number),
  resolvedDiscussionsCount: Schema.NullOr(Schema.Number),
  diffRefs: Schema.NullOr(Schema.Struct({ baseSha: Schema.NullOr(Schema.String) })),
  diffStatsSummary: Schema.NullOr(
    Schema.Struct({ additions: Schema.Number, deletions: Schema.Number, fileCount: Schema.Number }),
  ),
  diffStats: Schema.NullOr(
    Schema.Array(
      Schema.Struct({ path: Schema.String, additions: Schema.Number, deletions: Schema.Number }),
    ),
  ),
  userPermissions: Schema.Struct({ canMerge: Schema.Boolean }),
  headPipeline: Schema.NullOr(
    Schema.Struct({
      status: Schema.String,
      jobs: Schema.optionalKey(Schema.NullOr(connectionSchema(JobSchema))),
    }),
  ),
})

export type GitlabDetail = SchemaType<typeof DetailSchema>

const JOB_STATUSES: ReadonlyMap<string, ChangeRequestCheckStatus> = new Map([
  ['SUCCESS', 'passed'],
  ['FAILED', 'failed'],
  ['CANCELED', 'cancelled'],
  ['CANCELING', 'cancelled'],
  ['SKIPPED', 'skipped'],
  ['MANUAL', 'skipped'],
  ['CREATED', 'pending'],
  ['WAITING_FOR_RESOURCE', 'pending'],
  ['PREPARING', 'pending'],
  ['WAITING_FOR_CALLBACK', 'pending'],
  ['PENDING', 'pending'],
  ['RUNNING', 'pending'],
  ['SCHEDULED', 'pending'],
])

/** A job's or pipeline's status as a check status. A manual job waits for a person, never on its own. */
export function jobStatus(status: string | null) {
  return status === null ? 'unknown' : (JOB_STATUSES.get(status.toUpperCase()) ?? 'unknown')
}

/** The methods a merge of this request may use: GitLab squashes or not, as the project allows. */
export function mergeMethodsOf(detail: Pick<GitlabDetail, 'squashOnMerge' | 'squashReadOnly'>) {
  const methods: readonly ChangeRequestMergeMethod[] = detail.squashReadOnly
    ? [detail.squashOnMerge ? 'squash' : 'merge']
    : ['merge', 'squash']
  return methods
}

const MERGE_BLOCKERS: ReadonlyMap<string, string> = new Map([
  ['CONFLICT', 'Resolve merge conflicts before merging.'],
  ['DRAFT_STATUS', 'Mark this merge request ready before merging.'],
  ['NOT_OPEN', 'Only an open merge request can be merged.'],
  ['NOT_APPROVED', 'The merge request needs approval before it can merge.'],
  ['REQUESTED_CHANGES', 'A reviewer requested changes. Resolve them before merging.'],
  ['DISCUSSIONS_NOT_RESOLVED', 'Resolve every thread before merging.'],
  ['CI_MUST_PASS', 'The pipeline must succeed before this merge request can merge.'],
  ['CI_STILL_RUNNING', 'The pipeline is still running.'],
  ['NEED_REBASE', 'Rebase the source branch onto the target branch before merging.'],
  ['BLOCKED_STATUS', 'Another merge request blocks this one.'],
  ['EXTERNAL_STATUS_CHECKS', 'External status checks must pass before merging.'],
  ['COMMITS_STATUS', 'The source branch is missing or has no commits.'],
  [
    'UNCHECKED',
    'GitLab is still working out whether this merge request can merge. Refresh in a moment.',
  ],
  [
    'CHECKING',
    'GitLab is still working out whether this merge request can merge. Refresh in a moment.',
  ],
  ['PREPARING', 'GitLab is still preparing this merge request. Refresh in a moment.'],
  ['APPROVALS_SYNCING', 'GitLab is still syncing approvals. Refresh in a moment.'],
])

function mergeBlocker(detail: GitlabDetail) {
  if (detail.state !== 'opened') return 'Only an open merge request can be merged.'
  if (detail.diffHeadSha === null) return 'The head commit is unavailable. Refresh before merging.'
  if (!detail.userPermissions.canMerge) return 'This account cannot merge this merge request.'
  const status = detail.detailedMergeStatus
  if (status === null || status === 'MERGEABLE') return null
  return (
    MERGE_BLOCKERS.get(status) ??
    `GitLab blocks this merge (${status.toLowerCase().replaceAll('_', ' ')}).`
  )
}

export function mergeAvailabilityOf(detail: GitlabDetail) {
  const reason = mergeBlocker(detail)
  const value: ChangeRequestMergeAvailability = {
    allowed: reason === null,
    reason,
    methods: mergeMethodsOf(detail),
  }
  return value
}

function unresolvedCount(detail: GitlabDetail) {
  const resolvable = detail.resolvableDiscussionsCount
  const resolved = detail.resolvedDiscussionsCount
  return resolvable === null || resolved === null ? null : Math.max(0, resolvable - resolved)
}

function detailChecks(host: string, detail: GitlabDetail) {
  return nodesOf(detail.headPipeline?.jobs ?? null).map((job) => ({
    name: job.name ?? 'job',
    status: jobStatus(job.status),
    url: job.webPath === null ? null : absoluteUrl(host, job.webPath),
  }))
}

function diffTotals(detail: GitlabDetail) {
  const totals = detail.diffStatsSummary
  return {
    changedFiles: totals?.fileCount ?? null,
    additions: totals?.additions ?? null,
    deletions: totals?.deletions ?? null,
  }
}

/** GitLab leaves the flag set on a request it merged; only an open request waits on auto-merge. */
function autoMergeOf(detail: GitlabDetail) {
  const enabled = detail.autoMergeEnabled && detail.state === 'opened'
  const method: ChangeRequestMergeMethod | null = enabled
    ? detail.squashOnMerge
      ? 'squash'
      : 'merge'
    : null
  return { enabled, method }
}

/**
 * Whether the head is in a fork and, when GitLab shows the fork, its namespace: the source
 * project's full path without its last segment, nested groups included.
 */
function headRepositoryOf(detail: GitlabDetail) {
  if (detail.sourceProjectId === null) return {}
  const crossRepository = detail.sourceProjectId !== detail.targetProjectId
  const path = detail.sourceProject?.fullPath ?? ''
  const slash = path.lastIndexOf('/')
  return crossRepository && slash > 0
    ? { crossRepository, headOwner: path.slice(0, slash) }
    : { crossRepository }
}

/**
 * The review states in which GitLab still waits on a reviewer: not yet reviewed, a review begun,
 * or an approval new commits reset. A reviewer with no state (an older GitLab) counts as asked.
 */
const WAITING_REVIEW_STATES = new Set(['UNREVIEWED', 'REVIEW_STARTED', 'UNAPPROVED'])

function waitsOn(reviewer: {
  readonly mergeRequestInteraction?: { readonly reviewState: string | null } | null
}) {
  const state = reviewer.mergeRequestInteraction?.reviewState ?? null
  return state === null || WAITING_REVIEW_STATES.has(state)
}

export function toDetail(repository: SourceControlRepositoryIdentity, detail: GitlabDetail) {
  const summary = toSummary(repository, detail)
  const files: VcsChangeRequestFile[] = (detail.diffStats ?? []).slice(0, DETAIL_ITEMS)
  const value: ChangeRequestDetail = {
    ...summary,
    reference: detail.iid,
    body: detail.description === null || detail.description === '' ? null : detail.description,
    ...diffTotals(detail),
    files,
    checks: detailChecks(repository.host, detail),
    commentsCount: detail.userNotesCount,
    reviewsCount: null,
    reviewThreadsCount: detail.resolvableDiscussionsCount,
    unresolvedReviewThreadsCount: unresolvedCount(detail),
    merge: mergeAvailabilityOf(detail),
    requestedReviewers: nodesOf(detail.reviewers).flatMap((reviewer) => {
      const actor = waitsOn(reviewer) ? toActor(repository.host, reviewer) : null
      return actor === null ? [] : [actor]
    }),
    autoMerge: autoMergeOf(detail),
    behindBase: detail.divergedFromTargetBranch,
    baseCommit: detail.diffRefs?.baseSha ?? null,
    ...headRepositoryOf(detail),
  }
  return value
}
