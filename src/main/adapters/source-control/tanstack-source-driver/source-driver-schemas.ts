import { Schema, type SchemaType } from '@shared/schema'

/*
 * The parts of TanStack Source's answers the driver reads, as live GET replies showed them on
 * source.tanstack.com. Times are epoch milliseconds. Fields the driver does not read are left
 * out, so a new field Source adds never fails a decode.
 */

const Login = Schema.String
const EpochMillis = Schema.Number

export const PULL_STATES = ['open', 'closed', 'merged'] as const

/**
 * Screening's verdict on a stranger's item: `visible`, or `screening`, `quarantined` or `hidden`
 * while a maintainer has not let it through. A comment or pull request carries it.
 */
const Moderation = Schema.optionalKey(Schema.NullOr(Schema.String))

/**
 * Whether screening holds an item: TanStack Source holds suspected prompt injections this way,
 * and OpenWaggle reads with a person's token, which may be a maintainer's that sees them. Held
 * text reaches neither the window nor the agent, as Source keeps it from agents.
 */
export function isHeld(item: { readonly moderation?: string | null }) {
  return (item.moderation ?? 'visible') !== 'visible'
}

/** A row of `GET /repos/{owner}/{repo}/pulls`. */
export const PullRowSchema = Schema.Struct({
  number: Schema.Number,
  title: Schema.String,
  state: Schema.Literals(PULL_STATES),
  draft: Schema.Boolean,
  author: Schema.NullOr(Login),
  labels: Schema.Array(Schema.String),
  /** The conversation's comment count; a list row says it, a detail's timeline does not. */
  comments: Schema.optionalKey(Schema.Number),
  base: Schema.String,
  /** The branch, or `refs/pull/<n>/head` for a request synced from GitHub. */
  head: Schema.String,
  headSha: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** GitHub's `owner:branch` or `branch` of a synced request. */
  githubHeadLabel: Schema.optionalKey(Schema.NullOr(Schema.String)),
  createdAt: EpochMillis,
  updatedAt: Schema.optionalKey(Schema.NullOr(EpochMillis)),
  moderation: Moderation,
})
export type SourcePullRow = SchemaType<typeof PullRowSchema>

/** `GET /repos/{owner}/{repo}/pulls/{n}`: metadata and stored facts, no files or commits. */
export const PullSchema = Schema.Struct({
  ...PullRowSchema.fields,
  body: Schema.NullOr(Schema.String),
  headRepo: Schema.optionalKey(Schema.NullOr(Schema.String)),
  headSha: Schema.NullOr(Schema.String),
  baseSha: Schema.optionalKey(Schema.NullOr(Schema.String)),
  mergeable: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  changedFiles: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  reviewRequests: Schema.optionalKey(Schema.Array(Login)),
  autoMerge: Schema.optionalKey(
    Schema.NullOr(Schema.Struct({ method: Schema.optionalKey(Schema.NullOr(Schema.String)) })),
  ),
  locked: Schema.optionalKey(Schema.Boolean),
  htmlUrl: Schema.optionalKey(Schema.String),
})
export type SourcePull = SchemaType<typeof PullSchema>

/** `GET /repos/{owner}/{repo}/pulls/{n}/checks`: the base branch's required checks. */
export const MergeChecksSchema = Schema.Struct({
  checks: Schema.Array(Schema.Struct({ name: Schema.String, state: Schema.String })),
  upToDate: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  mayMerge: Schema.Boolean,
  refusal: Schema.optionalKey(Schema.NullOr(Schema.String)),
})
export type SourceMergeChecks = SchemaType<typeof MergeChecksSchema>

/** `GET /repos/{owner}/{repo}/check-runs?sha=`: Source CI jobs and checks synced from GitHub. */
export const CheckRunSchema = Schema.Struct({
  /** A Source CI job's id; empty for a check synced from GitHub. */
  jobId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  name: Schema.String,
  status: Schema.String,
  conclusion: Schema.NullOr(Schema.String),
  startedAt: Schema.optionalKey(Schema.NullOr(EpochMillis)),
  completedAt: Schema.optionalKey(Schema.NullOr(EpochMillis)),
  summary: Schema.optionalKey(Schema.NullOr(Schema.String)),
  url: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** `github` for a synced check. */
  source: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** `full`, or `superseded` for a run a re-run replaced. */
  view: Schema.optionalKey(Schema.NullOr(Schema.String)),
})
export type SourceCheckRun = SchemaType<typeof CheckRunSchema>
export const CheckRunsSchema = Schema.Array(CheckRunSchema)

/** `GET /repos/{owner}/{repo}/pulls/{n}/files`. */
export const FilesSchema = Schema.Struct({
  headSha: Schema.NullOr(Schema.String),
  mergeBaseSha: Schema.NullOr(Schema.String),
  available: Schema.Boolean,
  unavailable: Schema.optionalKey(Schema.NullOr(Schema.String)),
  truncated: Schema.NullOr(Schema.Boolean),
  files: Schema.NullOr(
    Schema.Array(
      Schema.Struct({
        path: Schema.String,
        oldPath: Schema.optionalKey(Schema.NullOr(Schema.String)),
        status: Schema.String,
        binary: Schema.optionalKey(Schema.Boolean),
        additions: Schema.NullOr(Schema.Number),
        deletions: Schema.NullOr(Schema.Number),
        truncated: Schema.optionalKey(Schema.Boolean),
      }),
    ),
  ),
})
export type SourceFiles = SchemaType<typeof FilesSchema>

export const UserSchema = Schema.Struct({
  username: Schema.String,
  displayName: Schema.optionalKey(Schema.NullOr(Schema.String)),
})

export const RepositorySchema = Schema.Struct({
  defaultBranch: Schema.NullOr(Schema.String),
  empty: Schema.optionalKey(Schema.Boolean),
})

/** A row of `GET /search/issues`, which answers a bare list (at most 100) with no cursor. */
export const SearchRowSchema = Schema.Struct({
  repo: Schema.String,
  number: Schema.Number,
  kind: Schema.String,
  title: Schema.String,
  state: Schema.Literals(PULL_STATES),
  author: Schema.optionalKey(Schema.NullOr(Login)),
  labels: Schema.optionalKey(Schema.Array(Schema.String)),
  draft: Schema.optionalKey(Schema.Boolean),
  updatedAt: Schema.optionalKey(Schema.NullOr(EpochMillis)),
  htmlUrl: Schema.String,
})
export type SourceSearchRow = SchemaType<typeof SearchRowSchema>
export const SearchRowsSchema = Schema.Array(SearchRowSchema)
