import { Schema, type SchemaType } from '@shared/schema'
import { ACTOR, ActorSchema, PageInfoSchema } from './github-driver-schemas'

/* What the activity read selects: comments, reviews, review threads and timeline items. */

export const THREAD_COMMENTS = 30

const REACTIONS = 'reactionGroups { content viewerHasReacted reactors { totalCount } }'

const ReactionGroupsSchema = Schema.optionalKey(
  Schema.NullOr(
    Schema.Array(
      Schema.Struct({
        content: Schema.String,
        viewerHasReacted: Schema.Boolean,
        reactors: Schema.Struct({ totalCount: Schema.Number }),
      }),
    ),
  ),
)

const remarkFields = {
  id: Schema.String,
  body: Schema.String,
  createdAt: Schema.String,
  lastEditedAt: Schema.NullOr(Schema.String),
  url: Schema.optionalKey(Schema.NullOr(Schema.String)),
  viewerCanUpdate: Schema.optionalKey(Schema.Boolean),
  author: ActorSchema,
  reactionGroups: ReactionGroupsSchema,
}

export const COMMENT = `id body createdAt lastEditedAt url viewerCanUpdate author { ${ACTOR} } ${REACTIONS}`
export const CommentSchema = Schema.Struct(remarkFields)
export type GithubComment = SchemaType<typeof CommentSchema>

export const REVIEW = `${COMMENT} state submittedAt`
export const ReviewSchema = Schema.Struct({
  ...remarkFields,
  state: Schema.String,
  submittedAt: Schema.NullOr(Schema.String),
})
export type GithubReview = SchemaType<typeof ReviewSchema>

export const THREAD = `
  id path line originalLine diffSide isResolved isOutdated
  viewerCanResolve viewerCanUnresolve viewerCanReply
  comments(first: ${THREAD_COMMENTS}) { totalCount nodes { ${COMMENT} } }`
export const ThreadSchema = Schema.Struct({
  id: Schema.String,
  path: Schema.String,
  line: Schema.NullOr(Schema.Number),
  originalLine: Schema.NullOr(Schema.Number),
  diffSide: Schema.String,
  isResolved: Schema.Boolean,
  isOutdated: Schema.Boolean,
  viewerCanResolve: Schema.Boolean,
  viewerCanUnresolve: Schema.Boolean,
  viewerCanReply: Schema.Boolean,
  comments: Schema.Struct({
    totalCount: Schema.Number,
    nodes: Schema.NullOr(Schema.Array(Schema.NullOr(CommentSchema))),
  }),
})
export type GithubThread = SchemaType<typeof ThreadSchema>

export const TIMELINE_ITEM_TYPES = [
  'PULL_REQUEST_COMMIT',
  'HEAD_REF_FORCE_PUSHED_EVENT',
  'REVIEW_REQUESTED_EVENT',
  'LABELED_EVENT',
  'UNLABELED_EVENT',
  'RENAMED_TITLE_EVENT',
  'BASE_REF_CHANGED_EVENT',
  'READY_FOR_REVIEW_EVENT',
  'CONVERT_TO_DRAFT_EVENT',
  'CLOSED_EVENT',
  'REOPENED_EVENT',
  'MERGED_EVENT',
].join(', ')

const EVENT = `id createdAt actor { ${ACTOR} }`

export const TIMELINE_ITEM = `
  __typename
  ... on PullRequestCommit {
    id
    commit { abbreviatedOid messageHeadline committedDate author { user { login avatarUrl } } }
  }
  ... on HeadRefForcePushedEvent {
    ${EVENT} beforeCommit { abbreviatedOid } afterCommit { abbreviatedOid }
  }
  ... on ReviewRequestedEvent {
    ${EVENT}
    requestedReviewer { ... on User { login } ... on Bot { login } ... on Team { combinedSlug } }
  }
  ... on LabeledEvent { ${EVENT} label { name } }
  ... on UnlabeledEvent { ${EVENT} label { name } }
  ... on RenamedTitleEvent { ${EVENT} previousTitle currentTitle }
  ... on BaseRefChangedEvent { ${EVENT} previousRefName currentRefName }
  ... on ReadyForReviewEvent { ${EVENT} }
  ... on ConvertToDraftEvent { ${EVENT} }
  ... on ClosedEvent { ${EVENT} }
  ... on ReopenedEvent { ${EVENT} }
  ... on MergedEvent { ${EVENT} mergeRefName commit { abbreviatedOid } }`

const ShortCommit = Schema.optionalKey(
  Schema.NullOr(Schema.Struct({ abbreviatedOid: Schema.String })),
)
const optionalString = Schema.optionalKey(Schema.NullOr(Schema.String))

export const TimelineItemSchema = Schema.Struct({
  __typename: Schema.String,
  id: Schema.optionalKey(Schema.String),
  createdAt: optionalString,
  actor: Schema.optionalKey(ActorSchema),
  commit: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        abbreviatedOid: Schema.String,
        messageHeadline: optionalString,
        committedDate: optionalString,
        author: Schema.optionalKey(
          Schema.NullOr(
            Schema.Struct({
              user: Schema.NullOr(
                Schema.Struct({
                  login: Schema.String,
                  avatarUrl: Schema.optionalKey(Schema.NullOr(Schema.String)),
                }),
              ),
            }),
          ),
        ),
      }),
    ),
  ),
  beforeCommit: ShortCommit,
  afterCommit: ShortCommit,
  requestedReviewer: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        login: Schema.optionalKey(Schema.String),
        combinedSlug: Schema.optionalKey(Schema.String),
      }),
    ),
  ),
  label: Schema.optionalKey(Schema.NullOr(Schema.Struct({ name: Schema.String }))),
  previousTitle: optionalString,
  currentTitle: optionalString,
  previousRefName: optionalString,
  currentRefName: optionalString,
  mergeRefName: optionalString,
})
export type GithubTimelineItem = SchemaType<typeof TimelineItemSchema>

export function pagedSchema<S extends Schema.Top>(node: S) {
  return Schema.optionalKey(
    Schema.Struct({
      pageInfo: PageInfoSchema,
      nodes: Schema.NullOr(Schema.Array(Schema.NullOr(node))),
    }),
  )
}

export const ActivityReply = Schema.Struct({
  repository: Schema.NullOr(
    Schema.Struct({
      pullRequest: Schema.NullOr(
        Schema.Struct({
          comments: pagedSchema(CommentSchema),
          reviews: pagedSchema(ReviewSchema),
          reviewThreads: pagedSchema(ThreadSchema),
          timelineItems: pagedSchema(TimelineItemSchema),
        }),
      ),
    }),
  ),
})
