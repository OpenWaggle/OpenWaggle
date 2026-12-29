import { Schema, type SchemaType } from '@shared/schema'
import {
  CHANGE_REQUEST_MERGE_METHODS,
  type ChangeRequestMergeMethod,
  type SourceControlRepositoryIdentity,
  type VcsChangeRequestFile,
} from '@shared/types/change-request'
import type { ChangeRequestActor, ChangeRequestDetail } from '@shared/types/change-request-hosted'
import {
  CheckContextSchema,
  checkContextSelection,
  toGithubChecks,
} from './github-driver-check-contexts'
import { githubMergeAvailability } from './github-driver-merge-availability'
import {
  rollupOf,
  summaryFields,
  summarySelection,
  toReviewDecision,
  toSummary,
} from './github-driver-pull-request'
import { connectionSchema, nodesOf } from './github-driver-schemas'
import {
  CHECK_SUITES_SELECTION,
  CheckSuitesSchema,
  waitingRunChecks,
  withWaitingRuns,
  workflowAuthorOf,
} from './github-driver-workflow-runs'

/*
 * The detail of one pull request: the row plus its body, counts, files, checks, reviewers,
 * auto-merge and what blocks a merge. An action reads it again after its mutation, so it hands
 * back the request as GitHub left it.
 */

const DETAIL_FILES = 100
const DETAIL_THREADS = 100
const DETAIL_REVIEWERS = 50
const DETAIL_CHECKS = 100

export const REQUESTED_REVIEWER = `
  requestedReviewer {
    __typename
    ... on User { login name avatarUrl }
    ... on Bot { login avatarUrl }
    ... on Mannequin { login }
    ... on Team { slug combinedSlug teamName: name teamAvatarUrl: avatarUrl }
  }`

export const RequestedReviewerSchema = Schema.NullOr(
  Schema.Struct({
    __typename: Schema.String,
    login: Schema.optionalKey(Schema.String),
    name: Schema.optionalKey(Schema.NullOr(Schema.String)),
    avatarUrl: Schema.optionalKey(Schema.NullOr(Schema.String)),
    slug: Schema.optionalKey(Schema.String),
    combinedSlug: Schema.optionalKey(Schema.String),
    teamName: Schema.optionalKey(Schema.NullOr(Schema.String)),
    teamAvatarUrl: Schema.optionalKey(Schema.NullOr(Schema.String)),
  }),
)
type GithubRequestedReviewer = SchemaType<typeof RequestedReviewerSchema>

/** Variables a detail selection needs beside the request's own. */
export function detailVariables(cloud: boolean, number: number) {
  return cloud ? { number, headRef: `refs/pull/${number}/head` } : { number }
}

/** Declarations of `detailVariables`, for a query that selects the detail. */
export function detailVariableDeclarations(cloud: boolean) {
  return cloud ? '$number: Int!, $headRef: String!' : '$number: Int!'
}

/** How far the head is behind its base reads `baseRef.compare`, which Enterprise Server may lack. */
export function detailSelection(cloud: boolean) {
  return `
    ${summarySelection(cloud)}
    id body additions deletions changedFiles baseRefOid isCrossRepository headRepositoryOwner { login }
    repository { viewerPermission mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed }
    files(first: ${DETAIL_FILES}) { nodes { path additions deletions } }
    comments { totalCount }
    reviews { totalCount }
    reviewThreads(first: ${DETAIL_THREADS}) { totalCount nodes { isResolved } }
    reviewRequests(first: ${DETAIL_REVIEWERS}) { nodes { ${REQUESTED_REVIEWER} } }
    autoMergeRequest { mergeMethod }
    ${cloud ? 'baseRef { compare(headRef: $headRef) { behindBy } }' : ''}
    commits(last: 1) { nodes { commit { ${CHECK_SUITES_SELECTION} statusCheckRollup { state
      contexts(first: ${DETAIL_CHECKS}) { nodes { ${checkContextSelection(cloud)} } }
    } } } }`
}

export const DetailSchema = Schema.Struct({
  ...summaryFields,
  id: Schema.String,
  body: Schema.NullOr(Schema.String),
  baseRefOid: Schema.optionalKey(Schema.NullOr(Schema.String)),
  isCrossRepository: Schema.optionalKey(Schema.Boolean),
  headRepositoryOwner: Schema.optionalKey(Schema.NullOr(Schema.Struct({ login: Schema.String }))),
  additions: Schema.NullOr(Schema.Number),
  deletions: Schema.NullOr(Schema.Number),
  changedFiles: Schema.NullOr(Schema.Number),
  repository: Schema.Struct({
    name: Schema.String,
    owner: Schema.Struct({ login: Schema.String }),
    viewerPermission: Schema.NullOr(Schema.String),
    mergeCommitAllowed: Schema.Boolean,
    squashMergeAllowed: Schema.Boolean,
    rebaseMergeAllowed: Schema.Boolean,
  }),
  files: Schema.NullOr(
    connectionSchema(
      Schema.Struct({ path: Schema.String, additions: Schema.Number, deletions: Schema.Number }),
    ),
  ),
  comments: Schema.Struct({ totalCount: Schema.Number }),
  reviews: Schema.NullOr(Schema.Struct({ totalCount: Schema.Number })),
  reviewThreads: Schema.Struct({
    totalCount: Schema.Number,
    nodes: Schema.NullOr(
      Schema.Array(Schema.NullOr(Schema.Struct({ isResolved: Schema.Boolean }))),
    ),
  }),
  reviewRequests: Schema.NullOr(
    connectionSchema(Schema.Struct({ requestedReviewer: RequestedReviewerSchema })),
  ),
  autoMergeRequest: Schema.NullOr(Schema.Struct({ mergeMethod: Schema.NullOr(Schema.String) })),
  baseRef: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({ compare: Schema.NullOr(Schema.Struct({ behindBy: Schema.Number })) }),
    ),
  ),
  commits: Schema.Struct({
    nodes: Schema.NullOr(
      Schema.Array(
        Schema.NullOr(
          Schema.Struct({
            commit: Schema.Struct({
              checkSuites: CheckSuitesSchema,
              statusCheckRollup: Schema.NullOr(
                Schema.Struct({
                  state: Schema.String,
                  contexts: Schema.Struct({
                    nodes: Schema.NullOr(Schema.Array(Schema.NullOr(CheckContextSchema))),
                  }),
                }),
              ),
            }),
          }),
        ),
      ),
    ),
  }),
})
export type GithubDetail = SchemaType<typeof DetailSchema>

const GRAPHQL_MERGE_METHODS: ReadonlyMap<string, ChangeRequestMergeMethod> = new Map([
  ['MERGE', 'merge'],
  ['SQUASH', 'squash'],
  ['REBASE', 'rebase'],
])

export function toMergeMethod(method: string | null) {
  return method === null ? null : (GRAPHQL_MERGE_METHODS.get(method) ?? null)
}

/** The merge methods the repository allows, in the contract's order. */
export function allowedMergeMethods(
  repository: Pick<
    GithubDetail['repository'],
    'mergeCommitAllowed' | 'squashMergeAllowed' | 'rebaseMergeAllowed'
  >,
) {
  const allowed: Readonly<Record<ChangeRequestMergeMethod, boolean>> = {
    merge: repository.mergeCommitAllowed,
    squash: repository.squashMergeAllowed,
    rebase: repository.rebaseMergeAllowed,
  }
  return CHANGE_REQUEST_MERGE_METHODS.filter((method) => allowed[method])
}

/** A requested user, bot or team as an actor; a team goes by `org/slug`. */
export function toRequestedActor(reviewer: GithubRequestedReviewer) {
  if (reviewer === null) return null
  const login = reviewer.__typename === 'Team' ? reviewer.combinedSlug : reviewer.login
  if (login === undefined) return null
  const name = reviewer.__typename === 'Team' ? reviewer.teamName : reviewer.name
  const avatarUrl = reviewer.__typename === 'Team' ? reviewer.teamAvatarUrl : reviewer.avatarUrl
  const actor: ChangeRequestActor = {
    login,
    ...(name === undefined || name === null || name === '' ? {} : { name }),
    ...(avatarUrl === undefined || avatarUrl === null ? {} : { avatarUrl }),
    isBot: reviewer.__typename === 'Bot',
  }
  return actor
}

/** Whether the head is a fork's, and then whose: `headOwner` only for a cross-repository head. */
function headRepositoryFields(detail: GithubDetail) {
  if (detail.isCrossRepository === undefined) return {}
  const owner = detail.headRepositoryOwner?.login ?? null
  return {
    crossRepository: detail.isCrossRepository,
    ...(detail.isCrossRepository && owner !== null ? { headOwner: owner } : {}),
  }
}

function unresolvedThreads(detail: GithubDetail) {
  const threads = nodesOf(detail.reviewThreads)
  // Only a full count is a count: past the first page some threads were not read.
  if (threads.length < detail.reviewThreads.totalCount) return null
  return threads.filter((thread) => !thread.isResolved).length
}

export function toDetail(repository: SourceControlRepositoryIdentity, detail: GithubDetail) {
  const summary = toSummary(repository, detail)
  const rollup = rollupOf(detail)
  // A detail has no flag for a cut list: past the first suites a waiting run is missed here, and
  // the checks read, which the Checks tab and the merge verdict use, says it is truncated.
  const waiting = waitingRunChecks(
    nodesOf(detail.commits)[0]?.commit.checkSuites,
    workflowAuthorOf(detail),
  )
  const checks = [...toGithubChecks(nodesOf(rollup?.contexts ?? null)), ...waiting].map(
    (entry) => entry.check,
  )
  const methods = allowedMergeMethods(detail.repository)
  const files: readonly VcsChangeRequestFile[] = nodesOf(detail.files)
  const behindBy = detail.baseRef?.compare?.behindBy
  const merge = githubMergeAvailability({
    state: summary.state,
    headCommit: summary.headCommit,
    viewerPermission: detail.repository.viewerPermission,
    mergeable: detail.mergeable,
    mergeStateStatus: detail.mergeStateStatus ?? null,
    reviewDecision: toReviewDecision(detail.reviewDecision),
    checks,
    methods,
  })
  const value: ChangeRequestDetail = {
    ...summary,
    reference: String(detail.number),
    body: detail.body === '' ? null : detail.body,
    changedFiles: detail.changedFiles,
    additions: detail.additions,
    deletions: detail.deletions,
    files,
    checksState: withWaitingRuns(summary.checksState, checks),
    checks: checks.map(({ name, status, url, waitingOn }) =>
      waitingOn === undefined ? { name, status, url } : { name, status, url, waitingOn },
    ),
    commentsCount: detail.comments.totalCount,
    reviewsCount: detail.reviews?.totalCount ?? null,
    reviewThreadsCount: detail.reviewThreads.totalCount,
    unresolvedReviewThreadsCount: unresolvedThreads(detail),
    merge,
    requestedReviewers: nodesOf(detail.reviewRequests).flatMap((request) => {
      const actor = toRequestedActor(request.requestedReviewer)
      return actor === null ? [] : [actor]
    }),
    autoMerge: {
      enabled: detail.autoMergeRequest !== null,
      method: toMergeMethod(detail.autoMergeRequest?.mergeMethod ?? null),
    },
    ...(behindBy === undefined ? {} : { behindBase: behindBy > 0 }),
    baseCommit: detail.baseRefOid ?? null,
    ...headRepositoryFields(detail),
  }
  return value
}
