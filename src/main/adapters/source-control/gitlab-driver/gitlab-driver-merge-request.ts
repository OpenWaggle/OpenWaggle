import { Schema, type SchemaType } from '@shared/schema'
import type {
  ChangeRequestMergeability,
  ChangeRequestReviewDecision,
  ChangeRequestState,
  SourceControlRepositoryIdentity,
} from '@shared/types/change-request'
import type {
  ChangeRequestChecksState,
  ChangeRequestSummary,
} from '@shared/types/change-request-hosted'
import {
  ACTOR,
  ActorSchema,
  connectionSchema,
  LABEL,
  LabelSchema,
  nodesOf,
  toLabel,
} from './gitlab-driver-schemas'
import { draftlessTitle } from './gitlab-driver-draft-title'
import { httpsLink } from '../change-request-driver-support'

/*
 * One merge request as a list row or a header shows it. A single GraphQL selection carries what
 * GitLab's REST list lacks: the head pipeline's status for the checks state, and the approvals and
 * reviewer states for the review decision. `userNotesCount` (the people's notes, not the system's)
 * is in 16.3. The list gives no checks counts: a pipeline's job counts are `totalJobs` and
 * `jobs { count }`, which only later GitLab has, and a connection per row risks the query's
 * complexity limit, so a row says its pipeline's status and no more.
 */

export const SUMMARY = `iid title webUrl state draft sourceBranch targetBranch diffHeadSha updatedAt
  detailedMergeStatus conflicts approved userNotesCount
  author { ${ACTOR} }
  approvedBy { nodes { username } }
  reviewers { nodes { ${ACTOR} mergeRequestInteraction { reviewState } } }
  headPipeline { status }
  labels { nodes { ${LABEL} } }`

const ReviewerSchema = Schema.Struct({
  ...ActorSchema.fields,
  mergeRequestInteraction: Schema.optionalKey(
    Schema.NullOr(Schema.Struct({ reviewState: Schema.NullOr(Schema.String) })),
  ),
})

export const SummarySchema = Schema.Struct({
  iid: Schema.String,
  title: Schema.String,
  webUrl: Schema.NullOr(Schema.String),
  state: Schema.String,
  draft: Schema.Boolean,
  sourceBranch: Schema.String,
  targetBranch: Schema.String,
  diffHeadSha: Schema.NullOr(Schema.String),
  updatedAt: Schema.NullOr(Schema.String),
  detailedMergeStatus: Schema.NullOr(Schema.String),
  conflicts: Schema.Boolean,
  approved: Schema.Boolean,
  userNotesCount: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  author: Schema.NullOr(ActorSchema),
  approvedBy: Schema.NullOr(connectionSchema(Schema.Struct({ username: Schema.String }))),
  reviewers: Schema.NullOr(connectionSchema(ReviewerSchema)),
  headPipeline: Schema.NullOr(Schema.Struct({ status: Schema.String })),
  labels: Schema.NullOr(connectionSchema(LabelSchema)),
})

export type GitlabSummary = SchemaType<typeof SummarySchema>

/** `locked` is the moment GitLab merges; the request is still open then. */
export function toState(state: string, draft: boolean) {
  const value: ChangeRequestState =
    state === 'merged' ? 'merged' : state === 'closed' ? 'closed' : draft ? 'draft' : 'open'
  return value
}

const PENDING_PIPELINE = new Set([
  'CREATED',
  'WAITING_FOR_RESOURCE',
  'PREPARING',
  'WAITING_FOR_CALLBACK',
  'PENDING',
  'RUNNING',
  'MANUAL',
  'SCHEDULED',
])
const FAILED_PIPELINE = new Set(['FAILED', 'CANCELED', 'CANCELING'])

/** A pipeline's status as a checks state; `none` when the request has no pipeline. */
export function pipelineChecksState(status: string | null) {
  let state: ChangeRequestChecksState = 'unknown'
  if (status === null) state = 'none'
  if (status === 'SUCCESS') state = 'passing'
  if (status === 'SKIPPED') state = 'none'
  if (status !== null && PENDING_PIPELINE.has(status)) state = 'pending'
  if (status !== null && FAILED_PIPELINE.has(status)) state = 'failing'
  return state
}

/**
 * GitLab has no single review decision. A reviewer who requested changes wins; then approvals.
 * `approved` means two things: with the approval rules feature (a paid tier) the rules are met, at
 * once when no rule needs any; without it (Free, CE) someone approved (`Approvable#approved?`:
 * `approvals.present?`, 16.3 to 19.6), and no rule waits for anyone. So a request needs a review
 * only when GitLab says its merge waits for approvals (`NOT_APPROVED`, which the approval check
 * reports only with the feature on). Another blocker GitLab reports first, such as a draft, hides
 * it.
 */
export function reviewDecisionOf(summary: GitlabSummary) {
  const reviewers = nodesOf(summary.reviewers)
  const approvers = nodesOf(summary.approvedBy)
  let decision: ChangeRequestReviewDecision = 'none'
  if (summary.detailedMergeStatus === 'NOT_APPROVED') decision = 'review-required'
  if (summary.approved && approvers.length > 0) decision = 'approved'
  if (
    reviewers.some(
      (reviewer) => reviewer.mergeRequestInteraction?.reviewState === 'REQUESTED_CHANGES',
    )
  ) {
    decision = 'changes-requested'
  }
  return decision
}

const STILL_CHECKING = new Set(['UNCHECKED', 'CHECKING', 'PREPARING', 'APPROVALS_SYNCING'])

export function mergeabilityOf(summary: Pick<GitlabSummary, 'detailedMergeStatus' | 'conflicts'>) {
  const status = summary.detailedMergeStatus
  let value: ChangeRequestMergeability = 'blocked'
  if (status === 'MERGEABLE') value = 'mergeable'
  if (status === null || STILL_CHECKING.has(status)) value = 'unknown'
  if (summary.conflicts || status === 'CONFLICT') value = 'conflicting'
  return value
}

/**
 * The web address of a request: GitLab's when it gave an `https:` one, else built from the
 * project.
 */
export function mergeRequestUrl(
  repository: SourceControlRepositoryIdentity,
  iid: string | number,
  given: string | null | undefined,
) {
  return (
    httpsLink(given) ??
    `https://${repository.host}/${repository.owner}/${repository.repository}/-/merge_requests/${iid}`
  )
}

export function toSummary(repository: SourceControlRepositoryIdentity, summary: GitlabSummary) {
  const labels = nodesOf(summary.labels).map(toLabel)
  const notes = summary.userNotesCount
  const value: ChangeRequestSummary = {
    repository,
    number: Number(summary.iid),
    title: summary.draft ? draftlessTitle(summary.title) : summary.title,
    url: mergeRequestUrl(repository, summary.iid, summary.webUrl),
    baseRef: summary.targetBranch,
    headRef: summary.sourceBranch,
    state: toState(summary.state, summary.draft),
    headCommit: summary.diffHeadSha,
    author: summary.author?.username ?? null,
    reviewDecision: reviewDecisionOf(summary),
    mergeability: mergeabilityOf(summary),
    checksState: pipelineChecksState(summary.headPipeline?.status ?? null),
    ...(typeof notes === 'number' ? { commentCount: notes } : {}),
    updatedAt: summary.updatedAt,
    labels,
  }
  return value
}
