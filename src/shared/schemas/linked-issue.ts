/**
 * Linked issues (issue #702, story 64): issues the Session Host records as belonging to a
 * Session's work. Each schema is the one source of its type in `@shared/types/linked-issue`.
 */
import { Schema, SchemaCheck } from '@shared/schema'

export const LINKED_ISSUE_SOURCES = ['composer', 'agent-tool', 'shell-command', 'person'] as const

export const ISSUE_SNAPSHOT_STATES = ['open', 'closed'] as const
export const ISSUE_SNAPSHOT_STATE_REASONS = ['completed', 'not-planned', 'reopened'] as const

const nonEmptyString = Schema.String.pipe(Schema.check(SchemaCheck.minLength(1)))
const count = Schema.Number.pipe(Schema.check(SchemaCheck.int(), SchemaCheck.nonNegative()))

export const linkedIssueSourceSchema = Schema.Literals(LINKED_ISSUE_SOURCES)

/**
 * Which issue a link points at, read from its URL. An issue on an unknown host or shape stays
 * a plain link holding its URL and host; `tracker` is an open string so extensions can register
 * additional trackers later.
 */
export const linkedIssueIdentitySchema = Schema.Struct({
  tracker: Schema.NullOr(nonEmptyString),
  host: Schema.NullOr(nonEmptyString),
  owner: Schema.NullOr(nonEmptyString),
  repository: Schema.NullOr(nonEmptyString),
  number: Schema.NullOr(count),
  url: nonEmptyString,
})

export const linkedIssueLabelSnapshotSchema = Schema.Struct({
  name: nonEmptyString,
  color: Schema.NullOr(Schema.String),
})

/** What the Host last read of a linked issue. */
export const linkedIssueSnapshotSchema = Schema.Struct({
  title: Schema.NullOr(Schema.String),
  state: Schema.NullOr(Schema.Literals(ISSUE_SNAPSHOT_STATES)),
  stateReason: Schema.NullOr(Schema.Literals(ISSUE_SNAPSHOT_STATE_REASONS)),
  labels: Schema.Array(linkedIssueLabelSnapshotSchema),
  commentCount: Schema.NullOr(count),
  updatedAt: Schema.NullOr(Schema.Number),
  readAt: Schema.Number,
})

/** Longest issue URL a window or agent may submit. */
export const MAX_ISSUE_URL_LENGTH = 2048

const issueUrl = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(1), SchemaCheck.maxLength(MAX_ISSUE_URL_LENGTH)),
)

export const linkedIssueTargetSchema = Schema.Union([
  Schema.Struct({ url: issueUrl }),
  Schema.Struct({ ...linkedIssueIdentitySchema.fields, url: issueUrl }),
])

/** Maximum Sessions covered by one summary read. */
export const LINKED_ISSUE_SUMMARY_MAX_SESSIONS = 1000

export const linkedIssueSummarySessionIdsSchema = Schema.Array(nonEmptyString).pipe(
  Schema.check(SchemaCheck.maxItems(LINKED_ISSUE_SUMMARY_MAX_SESSIONS)),
)

export const MAX_ISSUE_LINKED_SESSION_KEYS = 100
const MAX_ISSUE_KEY_LENGTH = 512

export const issueLinkedSessionKeysSchema = Schema.Array(
  Schema.String.pipe(
    Schema.check(SchemaCheck.minLength(1), SchemaCheck.maxLength(MAX_ISSUE_KEY_LENGTH)),
  ),
).pipe(Schema.check(SchemaCheck.maxItems(MAX_ISSUE_LINKED_SESSION_KEYS)))
