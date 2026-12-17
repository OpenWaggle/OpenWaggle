import { unknownField } from '@shared/schema'
import { Schema } from 'effect'

/** Shapes of the `gh api graphql` responses `pr:watch` reads; extra fields are ignored. */

const Nullish = <A, I>(schema: Schema.Codec<A, I>) => Schema.optionalKey(Schema.NullOr(schema))

const ActorSchema = Schema.Struct({ __typename: Schema.String, login: Schema.String })
export const PageInfoSchema = Schema.Struct({
  endCursor: Nullish(Schema.String),
  hasNextPage: Schema.Boolean,
})
const ReactionGroupSchema = Schema.Struct({
  content: Schema.String,
  reactors: Schema.Struct({
    nodes: Schema.Array(Schema.NullOr(Schema.Struct({ login: Schema.optionalKey(Schema.String) }))),
  }),
})
export const ThreadSchema = Schema.Struct({
  comments: Schema.Struct({
    nodes: Schema.Array(
      Schema.Struct({
        author: Nullish(ActorSchema),
        body: Schema.String,
        createdAt: Schema.String,
        databaseId: Schema.Number,
        url: Schema.String,
      }),
    ),
  }),
  id: Schema.String,
  isOutdated: Schema.Boolean,
  isResolved: Schema.Boolean,
  line: Nullish(Schema.Number),
  path: Schema.String,
})
export const CommentSchema = Schema.Struct({
  author: Nullish(ActorSchema),
  body: Schema.String,
  createdAt: Schema.String,
  databaseId: Schema.Number,
  reactionGroups: Nullish(Schema.Array(ReactionGroupSchema)),
  updatedAt: Schema.String,
  url: Schema.String,
})
export const ReviewSchema = Schema.Struct({
  author: Nullish(ActorSchema),
  body: Schema.String,
  commit: Nullish(Schema.Struct({ oid: Schema.String })),
  databaseId: Schema.Number,
  state: Schema.String,
  submittedAt: Nullish(Schema.String),
  url: Schema.String,
})
const CheckRunSchema = Schema.Struct({
  conclusion: Nullish(Schema.String),
  databaseId: Schema.Number,
  detailsUrl: Nullish(Schema.String),
  isRequired: Schema.Boolean,
  name: Schema.String,
  status: Schema.String,
})
const CheckSuiteSchema = Schema.Struct({
  app: Nullish(Schema.Struct({ slug: Schema.String })),
  // A node is null when GitHub lists a check run it cannot return yet: seen just after a push.
  checkRuns: Nullish(Schema.Struct({ nodes: Schema.Array(Schema.NullOr(CheckRunSchema)) })),
  workflowRun: Nullish(
    Schema.Struct({ databaseId: Schema.Number, workflow: Schema.Struct({ name: Schema.String }) }),
  ),
})
const StatusContextSchema = Schema.Struct({
  context: Schema.String,
  isRequired: Schema.Boolean,
  state: Schema.String,
  targetUrl: Nullish(Schema.String),
})

export function connectionSchema<A, I>(node: Schema.Codec<A, I>) {
  return Schema.Struct({ nodes: Schema.Array(node), pageInfo: PageInfoSchema })
}

export const HeadCommitSchema = Schema.Struct({
  checkSuites: Nullish(Schema.Struct({ nodes: Schema.Array(CheckSuiteSchema) })),
  oid: Schema.String,
  status: Nullish(Schema.Struct({ contexts: Schema.Array(StatusContextSchema) })),
})

export const SnapshotSchema = Schema.Struct({
  repository: Schema.Struct({
    pullRequest: Schema.Struct({
      comments: connectionSchema(CommentSchema),
      commits: Schema.Struct({ nodes: Schema.Array(Schema.Struct({ commit: HeadCommitSchema })) }),
      headRefOid: Schema.String,
      isDraft: Schema.Boolean,
      number: Schema.Number,
      reactionGroups: Nullish(Schema.Array(ReactionGroupSchema)),
      reviewDecision: Nullish(Schema.String),
      reviewRequests: Schema.Struct({
        nodes: Schema.Array(
          Schema.Struct({
            requestedReviewer: Nullish(
              Schema.Struct({
                __typename: Schema.String,
                login: Schema.optionalKey(Schema.String),
              }),
            ),
          }),
        ),
      }),
      reviewThreads: connectionSchema(ThreadSchema),
      reviews: connectionSchema(ReviewSchema),
      state: Schema.String,
      url: Schema.String,
    }),
  }),
  viewer: Schema.Struct({ login: Schema.String }),
})

/**
 * `GET /repos/{owner}/{repo}/commits/{sha}/check-runs` with `--paginate --slurp`: one entry per page.
 * Read over REST because GraphQL charges for annotations per check run (51 points a poll, not 1).
 */
export const RestCheckRunPagesSchema = Schema.Array(
  Schema.Struct({
    check_runs: Schema.Array(
      Schema.Struct({
        conclusion: Nullish(Schema.String),
        html_url: Nullish(Schema.String),
        id: Schema.Number,
        name: Schema.String,
        output: Schema.Struct({ annotations_count: Schema.Number }),
        status: Schema.String,
      }),
    ),
  }),
)

/** `GET /repos/{owner}/{repo}/check-runs/{id}/annotations`. */
export const RestAnnotationsSchema = Schema.Array(
  Schema.Struct({
    annotation_level: Nullish(Schema.String),
    message: Schema.String,
    path: Schema.String,
    start_line: Nullish(Schema.Number),
  }),
)

export const GraphqlResponseSchema = Schema.Struct({ data: unknownField })
