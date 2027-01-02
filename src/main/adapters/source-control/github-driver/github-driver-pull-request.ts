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
  CHECK_COUNTS_SELECTION,
  CheckCountsSchema,
  githubChecksCounts,
} from './github-driver-checks-counts'
import { connectionSchema, LABEL, LabelSchema, nodesOf, toLabel } from './github-driver-schemas'

/*
 * One pull request as a list row: the selection, its schema and its mapping. GitHub's enums are
 * read as strings and mapped here, so a value GitHub adds later reads as `unknown`, not a failure.
 */

const MAX_ROW_LABELS = 50

/**
 * The row's selection. `mergeStateStatus` and the rollup's check counts are asked for on github.com
 * and `*.ghe.com` only: older Enterprise Servers keep the first behind a preview and may lack the
 * second, and an unknown field fails the whole query. `comments` is the conversation's count, read
 * here so a list row needs no read of its own.
 */
export function summarySelection(cloud: boolean) {
  return `
    number title url state isDraft baseRefName headRefName headRefOid updatedAt
    mergeable ${cloud ? 'mergeStateStatus' : ''} reviewDecision
    author { login }
    repository { name owner { login } }
    labels(first: ${MAX_ROW_LABELS}) { nodes { ${LABEL} } }
    comments { totalCount }
    commits(last: 1) { nodes { commit { statusCheckRollup { state ${cloud ? CHECK_COUNTS_SELECTION : ''} } } } }`
}

const RollupStateSchema = Schema.NullOr(
  Schema.Struct({
    state: Schema.String,
    counts: Schema.optionalKey(Schema.NullOr(CheckCountsSchema)),
  }),
)

export const summaryFields = {
  number: Schema.Number,
  title: Schema.String,
  url: Schema.String,
  state: Schema.String,
  isDraft: Schema.Boolean,
  baseRefName: Schema.String,
  headRefName: Schema.String,
  headRefOid: Schema.NullOr(Schema.String),
  updatedAt: Schema.NullOr(Schema.String),
  mergeable: Schema.NullOr(Schema.String),
  mergeStateStatus: Schema.optionalKey(Schema.NullOr(Schema.String)),
  reviewDecision: Schema.NullOr(Schema.String),
  author: Schema.NullOr(Schema.Struct({ login: Schema.String })),
  repository: Schema.Struct({
    name: Schema.String,
    owner: Schema.Struct({ login: Schema.String }),
  }),
  labels: Schema.NullOr(connectionSchema(LabelSchema)),
  comments: Schema.optionalKey(Schema.Struct({ totalCount: Schema.Number })),
  commits: Schema.Struct({
    nodes: Schema.NullOr(
      Schema.Array(
        Schema.NullOr(
          Schema.Struct({ commit: Schema.Struct({ statusCheckRollup: RollupStateSchema }) }),
        ),
      ),
    ),
  }),
}

export const SummaryRowSchema = Schema.Struct(summaryFields)
export type GithubSummaryRow = SchemaType<typeof SummaryRowSchema>

export function toRequestState(state: string, isDraft: boolean) {
  const mapped: ChangeRequestState =
    state === 'MERGED' ? 'merged' : state === 'CLOSED' ? 'closed' : isDraft ? 'draft' : 'open'
  return mapped
}

const REVIEW_DECISIONS: ReadonlyMap<string, ChangeRequestReviewDecision> = new Map([
  ['APPROVED', 'approved'],
  ['CHANGES_REQUESTED', 'changes-requested'],
  ['REVIEW_REQUIRED', 'review-required'],
])

export function toReviewDecision(decision: string | null) {
  const mapped: ChangeRequestReviewDecision =
    decision === null ? 'none' : (REVIEW_DECISIONS.get(decision) ?? 'unknown')
  return mapped
}

const BLOCKING_MERGE_STATES = new Set(['BLOCKED', 'BEHIND'])

/**
 * `UNSTABLE` (a check that is not required failed) and `HAS_HOOKS` still merge on GitHub, so they
 * read as mergeable.
 */
export function toMergeability(mergeable: string | null, mergeStateStatus: string | null) {
  let mapped: ChangeRequestMergeability = 'unknown'
  if (mergeable === 'MERGEABLE') mapped = 'mergeable'
  if (mergeStateStatus !== null && BLOCKING_MERGE_STATES.has(mergeStateStatus)) mapped = 'blocked'
  if (mergeable === 'CONFLICTING' || mergeStateStatus === 'DIRTY') mapped = 'conflicting'
  return mapped
}

const ROLLUP_STATES: ReadonlyMap<string, ChangeRequestChecksState> = new Map([
  ['SUCCESS', 'passing'],
  ['FAILURE', 'failing'],
  ['ERROR', 'failing'],
  ['PENDING', 'pending'],
  ['EXPECTED', 'pending'],
])

/** The head commit's status rollup of a selection that read `commits(last: 1)`. */
export function rollupOf<R>(row: {
  readonly commits: {
    readonly nodes:
      | readonly ({ readonly commit: { readonly statusCheckRollup: R | null } } | null)[]
      | null
  }
}) {
  return nodesOf(row.commits)[0]?.commit.statusCheckRollup ?? null
}

/** GitHub's rollup state as a list row shows it: `none` when nothing reported on the head. */
export function checksStateOfRollup(state: string | null) {
  const mapped: ChangeRequestChecksState =
    state === null ? 'none' : (ROLLUP_STATES.get(state) ?? 'unknown')
  return mapped
}

export function toChecksState(row: Pick<GithubSummaryRow, 'commits'>) {
  return checksStateOfRollup(rollupOf(row)?.state ?? null)
}

/** The head's checks by outcome, when the row asked for the rollup's counts and the head has checks. */
export function toChecksCounts(row: Pick<GithubSummaryRow, 'commits'>) {
  return githubChecksCounts(rollupOf(row)?.counts)
}

/** The repository a row belongs to, on `host`. */
export function rowRepository(host: string, row: Pick<GithubSummaryRow, 'repository'>) {
  const repository: SourceControlRepositoryIdentity = {
    provider: 'github',
    host,
    owner: row.repository.owner.login,
    repository: row.repository.name,
  }
  return repository
}

export function toSummary(repository: SourceControlRepositoryIdentity, row: GithubSummaryRow) {
  const checksCounts = toChecksCounts(row)
  const summary: ChangeRequestSummary = {
    repository,
    number: row.number,
    title: row.title,
    url: row.url,
    baseRef: row.baseRefName,
    headRef: row.headRefName,
    state: toRequestState(row.state, row.isDraft),
    headCommit: row.headRefOid,
    author: row.author?.login ?? null,
    reviewDecision: toReviewDecision(row.reviewDecision),
    mergeability: toMergeability(row.mergeable, row.mergeStateStatus ?? null),
    checksState: toChecksState(row),
    ...(checksCounts === null ? {} : { checksCounts }),
    ...(row.comments === undefined ? {} : { commentCount: row.comments.totalCount }),
    updatedAt: row.updatedAt,
    labels: nodesOf(row.labels).map(toLabel),
  }
  return summary
}
