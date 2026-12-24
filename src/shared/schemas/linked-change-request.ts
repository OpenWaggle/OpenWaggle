/**
 * Linked change requests (glossary: Linked change request): the change requests the Session Host
 * records as belonging to a Session's work. Each schema is the one source of its type in
 * `@shared/types/linked-change-request`; the Host decodes window requests and its own stored rows
 * with them.
 */
import { Schema, SchemaCheck } from '@shared/schema'
import { MAX_LINKED_SESSION_KEYS } from '@shared/types/change-request-linked-sessions'

/** Where a link came from. Only `branch` respects a link the person dismissed. */
export const LINKED_CHANGE_REQUEST_SOURCES = [
  'branch',
  'composer',
  'agent-tool',
  'shell-command',
  'person',
] as const

/**
 * The provider a request URL's shape names. `tanstack-source` is recognised by shape before
 * OpenWaggle has a driver for it; a URL of any other shape is a plain link with no provider.
 */
export const LINKED_CHANGE_REQUEST_PROVIDERS = ['github', 'gitlab', 'tanstack-source'] as const

export const CHANGE_REQUEST_SNAPSHOT_STATES = ['open', 'draft', 'merged', 'closed'] as const

export const CHANGE_REQUEST_SNAPSHOT_REVIEW_DECISIONS = [
  'approved',
  'changes-requested',
  'review-required',
  'none',
  'unknown',
] as const

const nonEmptyString = Schema.String.pipe(Schema.check(SchemaCheck.minLength(1)))
const count = Schema.Number.pipe(Schema.check(SchemaCheck.int(), SchemaCheck.nonNegative()))

export const linkedChangeRequestSourceSchema = Schema.Literals(LINKED_CHANGE_REQUEST_SOURCES)

/**
 * Which request a link points at, always read from its URL. A URL of no known shape is a plain
 * link: it keeps only its URL (and the host when the URL has one) and every other field is null.
 * A GitHub-shaped URL on a host nobody said is GitHub keeps its owner, repository and number but
 * no provider.
 */
export const linkedChangeRequestIdentitySchema = Schema.Struct({
  provider: Schema.NullOr(Schema.Literals(LINKED_CHANGE_REQUEST_PROVIDERS)),
  host: Schema.NullOr(nonEmptyString),
  /** GitHub or TanStack Source owner, or the full GitLab namespace. */
  owner: Schema.NullOr(nonEmptyString),
  repository: Schema.NullOr(nonEmptyString),
  /** The provider-local number (GitHub, TanStack Source) or IID (GitLab). */
  number: Schema.NullOr(count),
  url: nonEmptyString,
})

export const linkedChangeRequestChecksSchema = Schema.Struct({
  passed: count,
  failed: count,
  pending: count,
  failedNames: Schema.Array(Schema.String),
})

/**
 * What the Host last read of a request. Every field but `readAt` may be unknown: a link made from a
 * branch lookup knows the title, state and refs but not the checks.
 */
export const linkedChangeRequestSnapshotSchema = Schema.Struct({
  title: Schema.NullOr(Schema.String),
  state: Schema.NullOr(Schema.Literals(CHANGE_REQUEST_SNAPSHOT_STATES)),
  headRef: Schema.NullOr(Schema.String),
  baseRef: Schema.NullOr(Schema.String),
  checks: Schema.NullOr(linkedChangeRequestChecksSchema),
  reviewDecision: Schema.NullOr(Schema.Literals(CHANGE_REQUEST_SNAPSHOT_REVIEW_DECISIONS)),
  unresolvedCommentCount: Schema.NullOr(count),
  /** When the provider last updated the request, epoch milliseconds. */
  updatedAt: Schema.NullOr(Schema.Number),
  /** When the Host read this snapshot, epoch milliseconds. */
  readAt: Schema.Number,
})

/**
 * What a window or the agent names to link: a URL, or an identity it already holds. Either way
 * the Host reads the identity from the URL and ignores the other fields.
 */
export const linkedChangeRequestTargetSchema = Schema.Union([
  Schema.Struct({ url: nonEmptyString }),
  linkedChangeRequestIdentitySchema,
])

/**
 * The Sessions a summary read covers: the most ids a caller may name, and the most Sessions a read
 * that names none returns (the most recently updated, with `truncated` when others have links).
 */
export const LINKED_CHANGE_REQUEST_SUMMARY_MAX_SESSIONS = 1000

export const linkedChangeRequestSummarySessionIdsSchema = Schema.Array(nonEmptyString).pipe(
  Schema.check(SchemaCheck.maxItems(LINKED_CHANGE_REQUEST_SUMMARY_MAX_SESSIONS)),
)

const MAX_REQUEST_KEY_LENGTH = 512

/** The request keys `change-requests:linked-sessions` names, up to `MAX_LINKED_SESSION_KEYS`. */
export const changeRequestLinkedSessionKeysSchema = Schema.Array(
  nonEmptyString.pipe(Schema.check(SchemaCheck.maxLength(MAX_REQUEST_KEY_LENGTH))),
).pipe(Schema.check(SchemaCheck.maxItems(MAX_LINKED_SESSION_KEYS)))
