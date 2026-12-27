import { Schema, type SchemaType } from '@shared/schema'
import type {
  ChangeRequestCheckStatus,
  ChangeRequestMergeAvailability,
  ChangeRequestMergeMethod,
  SourceControlRepositoryIdentity,
  VcsChangeRequestFile,
} from '@shared/types/change-request'
import type { ChangeRequestDetail } from '@shared/types/change-request-hosted'
import type { LaterField } from './gitlab-api-fields'
import { SUMMARY, SummarySchema, toSummary } from './gitlab-driver-merge-request'
import { absoluteUrl, connectionSchema, nodesOf, toActor } from './gitlab-driver-schemas'

/* One merge request as the inspector and the page's header show it. */

/** At most this many changed files and pipeline jobs ride in a detail; the Code tab pages the rest. */
const DETAIL_ITEMS = 100

/**
 * Whether the request's squash rule is fixed: the request's own field from GitLab 17.10, the
 * project's before it (the same rule then: GitLab 17.9 reads the request's squash option from its
 * target project's settings).
 */
export function squashRuleSelection(lacking: ReadonlySet<LaterField>) {
  return lacking.has('MergeRequest.squashReadOnly')
    ? 'project { squashReadOnly }'
    : 'squashReadOnly'
}

/** GitLab 17.7 counts the threads; an older one gives one page of them to count. */
function threadCountSelection(lacking: ReadonlySet<LaterField>) {
  return lacking.has('MergeRequest.resolvableDiscussionsCount') ||
    lacking.has('MergeRequest.resolvedDiscussionsCount')
    ? `discussions(first: ${DETAIL_ITEMS}) { pageInfo { hasNextPage } nodes { resolvable resolved } }`
    : 'resolvableDiscussionsCount resolvedDiscussionsCount'
}

export const detailSelection = (lacking: ReadonlySet<LaterField>) => `${SUMMARY}
  id description sourceProjectId targetProjectId sourceProject { fullPath }
  squashOnMerge ${squashRuleSelection(lacking)} autoMergeEnabled divergedFromTargetBranch
  userNotesCount ${threadCountSelection(lacking)}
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

/** The request's squash rule, or the project's on a GitLab older than 17.10. */
export const SquashRuleFields = {
  squashReadOnly: Schema.optionalKey(Schema.Boolean),
  project: Schema.optionalKey(Schema.Struct({ squashReadOnly: Schema.Boolean })),
}

export const DetailSchema = Schema.Struct({
  ...SummarySchema.fields,
  id: Schema.String,
  description: Schema.NullOr(Schema.String),
  sourceProjectId: Schema.NullOr(Schema.Number),
  // Null when the fork is deleted or hidden from the account.
  sourceProject: Schema.NullOr(Schema.Struct({ fullPath: Schema.String })),
  targetProjectId: Schema.Number,
  squashOnMerge: Schema.Boolean,
  ...SquashRuleFields,
  autoMergeEnabled: Schema.Boolean,
  divergedFromTargetBranch: Schema.Boolean,
  userNotesCount: Schema.NullOr(Schema.Number),
  resolvableDiscussionsCount: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  resolvedDiscussionsCount: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  discussions: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        pageInfo: Schema.Struct({ hasNextPage: Schema.Boolean }),
        nodes: Schema.Array(
          Schema.Struct({ resolvable: Schema.Boolean, resolved: Schema.Boolean }),
        ),
      }),
    ),
  ),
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

interface SquashRule {
  readonly squashOnMerge: boolean
  readonly squashReadOnly?: boolean
  readonly project?: { readonly squashReadOnly: boolean }
}

/**
 * The methods a merge of this request may use. A project that always or never squashes fixes the
 * method, and `squashOnMerge` says which; otherwise the person picks, and the merge sets the
 * request's squash flag to match (`gitlab-driver-merge.ts`).
 */
export function mergeMethodsOf(request: SquashRule) {
  const fixed = request.squashReadOnly ?? request.project?.squashReadOnly ?? false
  const methods: readonly ChangeRequestMergeMethod[] = fixed
    ? [request.squashOnMerge ? 'squash' : 'merge']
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

/** Resolvable threads and those resolved: GitLab's counts, or one whole page of threads counted. */
function threadCounts(detail: GitlabDetail) {
  const page = detail.discussions
  if (page !== undefined) {
    if (page === null || page.pageInfo.hasNextPage) return { resolvable: null, resolved: null }
    const resolvable = page.nodes.filter((thread) => thread.resolvable)
    return {
      resolvable: resolvable.length,
      resolved: resolvable.filter((thread) => thread.resolved).length,
    }
  }
  return {
    resolvable: detail.resolvableDiscussionsCount ?? null,
    resolved: detail.resolvedDiscussionsCount ?? null,
  }
}

function unresolvedCount(counts: ReturnType<typeof threadCounts>) {
  const { resolvable, resolved } = counts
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
  const threads = threadCounts(detail)
  const value: ChangeRequestDetail = {
    ...summary,
    reference: detail.iid,
    body: detail.description === null || detail.description === '' ? null : detail.description,
    ...diffTotals(detail),
    files,
    checks: detailChecks(repository.host, detail),
    commentsCount: detail.userNotesCount,
    reviewsCount: null,
    reviewThreadsCount: threads.resolvable,
    unresolvedReviewThreadsCount: unresolvedCount(threads),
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
