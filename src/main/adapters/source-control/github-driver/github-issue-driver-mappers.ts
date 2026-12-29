import { Schema, type SchemaType } from '@shared/schema'
import type {
  IssueAuthor,
  IssueInvolvement,
  IssueLabel,
  IssueListFilters,
  IssueListState,
  IssueReactionGroup,
  IssueState,
  IssueStateReason,
  IssueSummary,
} from '@shared/types/issue-tracker'
import { PageInfoSchema } from './github-driver-schemas'

const MAX_LABELS = 30
const MAX_ASSIGNEES = 20

export const ActorSchema = Schema.NullOr(
  Schema.Struct({
    login: Schema.String,
    name: Schema.optionalKey(Schema.NullOr(Schema.String)),
    avatarUrl: Schema.optionalKey(Schema.NullOr(Schema.String)),
  }),
)

const LabelNodeSchema = Schema.NullOr(
  Schema.Struct({
    name: Schema.String,
    color: Schema.NullOr(Schema.String),
    description: Schema.optionalKey(Schema.NullOr(Schema.String)),
  }),
)

const ReactionGroupSchema = Schema.Struct({
  content: Schema.String,
  viewerHasReacted: Schema.Boolean,
  reactors: Schema.Struct({ totalCount: Schema.Number }),
})

const IssueSummaryNodeSchema = Schema.Struct({
  number: Schema.Number,
  url: Schema.String,
  title: Schema.String,
  state: Schema.String,
  stateReason: Schema.optionalKey(Schema.NullOr(Schema.String)),
  createdAt: Schema.String,
  updatedAt: Schema.String,
  closedAt: Schema.NullOr(Schema.String),
  author: ActorSchema,
  assignees: Schema.Struct({ nodes: Schema.NullOr(Schema.Array(ActorSchema)) }),
  labels: Schema.Struct({ nodes: Schema.NullOr(Schema.Array(LabelNodeSchema)) }),
  comments: Schema.Struct({ totalCount: Schema.Number }),
  repository: Schema.optionalKey(Schema.Struct({ nameWithOwner: Schema.String })),
})

const IssueDetailNodeSchema = Schema.Struct({
  ...IssueSummaryNodeSchema.fields,
  body: Schema.String,
  locked: Schema.Boolean,
  reactionGroups: Schema.optionalKey(Schema.Array(ReactionGroupSchema)),
})

export const RepoListReply = Schema.Struct({
  repository: Schema.NullOr(
    Schema.Struct({
      issues: Schema.Struct({
        pageInfo: PageInfoSchema,
        nodes: Schema.NullOr(Schema.Array(Schema.NullOr(IssueSummaryNodeSchema))),
      }),
    }),
  ),
})

const SearchNodeSchema = Schema.Union([
  IssueSummaryNodeSchema,
  Schema.Struct({ __typename: Schema.String }),
])

export const SearchReply = Schema.Struct({
  search: Schema.Struct({
    pageInfo: PageInfoSchema,
    nodes: Schema.NullOr(Schema.Array(Schema.NullOr(SearchNodeSchema))),
  }),
})

export const DetailReply = Schema.Struct({
  repository: Schema.NullOr(Schema.Struct({ issue: Schema.NullOr(IssueDetailNodeSchema) })),
})

const CommentNodeSchema = Schema.NullOr(
  Schema.Struct({
    id: Schema.String,
    body: Schema.String,
    createdAt: Schema.String,
    updatedAt: Schema.String,
    url: Schema.String,
    viewerCanUpdate: Schema.Boolean,
    author: ActorSchema,
    reactionGroups: Schema.optionalKey(Schema.Array(ReactionGroupSchema)),
  }),
)

export const CommentsReply = Schema.Struct({
  repository: Schema.NullOr(
    Schema.Struct({
      issue: Schema.NullOr(
        Schema.Struct({
          comments: Schema.Struct({
            totalCount: Schema.Number,
            pageInfo: PageInfoSchema,
            nodes: Schema.NullOr(Schema.Array(CommentNodeSchema)),
          }),
        }),
      ),
    }),
  ),
})

export const PermissionsReply = Schema.Struct({
  repository: Schema.NullOr(
    Schema.Struct({
      viewerPermission: Schema.NullOr(Schema.String),
      issue: Schema.NullOr(
        Schema.Struct({
          viewerCanUpdate: Schema.Boolean,
          locked: Schema.Boolean,
        }),
      ),
    }),
  ),
})

export const IssueHtmlReply = Schema.Struct({
  repository: Schema.NullOr(
    Schema.Struct({ issue: Schema.NullOr(Schema.Struct({ bodyHTML: Schema.String })) }),
  ),
})

export const CommentHtmlReply = Schema.Struct({
  node: Schema.NullOr(
    Schema.Struct({
      bodyHTML: Schema.optionalKey(Schema.String),
      issue: Schema.optionalKey(
        Schema.NullOr(
          Schema.Struct({
            number: Schema.Number,
            repository: Schema.Struct({ nameWithOwner: Schema.String }),
          }),
        ),
      ),
    }),
  ),
})

const REACTION_MAP: Readonly<Record<string, string>> = {
  THUMBS_UP: 'thumbs-up',
  THUMBS_DOWN: 'thumbs-down',
  LAUGH: 'laugh',
  HOORAY: 'hooray',
  CONFUSED: 'confused',
  HEART: 'heart',
  ROCKET: 'rocket',
  EYES: 'eyes',
}

export function mapAuthor(actor: SchemaType<typeof ActorSchema>) {
  if (actor === null) return null
  const author: IssueAuthor = {
    login: actor.login,
    name: actor.name ?? null,
    avatarUrl: actor.avatarUrl ?? null,
  }
  return author
}

function mapState(raw: string) {
  const state: IssueState = raw.toUpperCase() === 'CLOSED' ? 'closed' : 'open'
  return state
}

function mapStateReason(raw: string | null | undefined) {
  if (!raw) return null
  const upper = raw.toUpperCase()
  if (upper === 'COMPLETED') return 'completed' as const
  if (upper === 'NOT_PLANNED') return 'not-planned' as const
  if (upper === 'REOPENED') return 'reopened' as const
  const none: IssueStateReason = null
  return none
}

export function mapReactions(
  groups: readonly SchemaType<typeof ReactionGroupSchema>[] | undefined,
) {
  const mapped: readonly IssueReactionGroup[] = (groups ?? [])
    .filter((group) => group.reactors.totalCount > 0)
    .map((group) => ({
      content: REACTION_MAP[group.content] ?? group.content.toLowerCase(),
      count: group.reactors.totalCount,
      viewerHasReacted: group.viewerHasReacted,
    }))
  return mapped
}

function mapLabels(nodes: readonly SchemaType<typeof LabelNodeSchema>[] | null) {
  const mapped: readonly IssueLabel[] = (nodes ?? []).flatMap((node) =>
    node === null
      ? []
      : [{ name: node.name, color: node.color, description: node.description ?? null }],
  )
  return mapped
}

export function mapSummary(
  host: string,
  fallbackRepository: string,
  node: SchemaType<typeof IssueSummaryNodeSchema>,
) {
  const assignees = (node.assignees.nodes ?? [])
    .map(mapAuthor)
    .filter((entry): entry is IssueAuthor => entry !== null)
  const summary: IssueSummary = {
    tracker: 'github',
    host,
    repository: node.repository?.nameWithOwner ?? fallbackRepository,
    number: node.number,
    url: node.url,
    title: node.title,
    state: mapState(node.state),
    stateReason: mapStateReason(node.stateReason),
    author: mapAuthor(node.author),
    assignees,
    labels: mapLabels(node.labels.nodes),
    commentCount: node.comments.totalCount,
    createdAt: node.createdAt,
    updatedAt: node.updatedAt,
    closedAt: node.closedAt,
  }
  return summary
}

export const SUMMARY_SELECTION = `
  number url title state stateReason createdAt updatedAt closedAt
  author { login avatarUrl ... on User { name } }
  assignees(first: ${MAX_ASSIGNEES}) { nodes { login name avatarUrl } }
  labels(first: ${MAX_LABELS}) { nodes { name color description } }
  comments { totalCount }
`

export const STATES_FOR: Readonly<Record<IssueListState, readonly string[]>> = {
  open: ['OPEN'],
  closed: ['CLOSED'],
  all: ['OPEN', 'CLOSED'],
}

const STATE_QUALIFIER: Readonly<Record<IssueListState, string | null>> = {
  open: 'is:open',
  closed: 'is:closed',
  all: null,
}

const INVOLVEMENT_QUALIFIER: Readonly<Record<IssueInvolvement | 'all', string>> = {
  involved: 'involves:@me',
  authored: 'author:@me',
  assigned: 'assignee:@me',
  mentioned: 'mentions:@me',
  all: 'involves:@me',
}

function quoted(value: string) {
  return `"${value.replaceAll('"', '')}"`
}

function appendFilterQualifiers(parts: string[], filters: IssueListFilters | undefined) {
  if (filters === undefined) return
  for (const repo of filters.repositories ?? []) parts.push(`repo:${repo}`)
  for (const label of filters.labels ?? []) parts.push(`label:${quoted(label)}`)
  if (filters.author) parts.push(`author:${filters.author}`)
  if (filters.assignee) parts.push(`assignee:${filters.assignee}`)
  if (filters.search) parts.push(filters.search)
}

export function buildSearchQuery(
  involvement: IssueInvolvement | 'all',
  state: IssueListState,
  filters: IssueListFilters | undefined,
) {
  const parts = ['is:issue']
  const stateToken = STATE_QUALIFIER[state]
  if (stateToken !== null) parts.push(stateToken)
  const hasRepos = (filters?.repositories?.length ?? 0) > 0
  if (involvement !== 'all' || !hasRepos) parts.push(INVOLVEMENT_QUALIFIER[involvement])
  appendFilterQualifiers(parts, filters)
  parts.push('archived:false', 'sort:updated-desc')
  return parts.join(' ')
}
