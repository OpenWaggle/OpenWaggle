/**
 * Linked change requests (glossary: Linked change request): the change requests the Session Host
 * records as belonging to a Session's work. Each schema is the one source of its type in
 * `@shared/types/linked-change-request`; the Host decodes window requests and its own stored rows
 * with them.
 */
import { Schema, SchemaCheck } from '@shared/schema'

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
  /** Counted in `pending` too: the pending checks that wait on a person (`waitingOn`). */
  waiting: Schema.optionalKey(count),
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

/** The longest request address a window may name, as the agent's pull request tools allow. */
export const MAX_CHANGE_REQUEST_URL_LENGTH = 2048

const requestUrl = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(1), SchemaCheck.maxLength(MAX_CHANGE_REQUEST_URL_LENGTH)),
)

/**
 * What a window or the agent names to link: a URL, or an identity it already holds. Either way
 * the Host reads the identity from the URL and keeps only it: the first member decodes any object
 * with a `url` and drops its other fields, so only the bounded URL reaches the Host. Bounded on
 * the way in, as every channel that takes it is: stored links decode with the identity schema,
 * which keeps no bound, so a link saved before the bound still reads.
 */
export const linkedChangeRequestTargetSchema = Schema.Union([
  Schema.Struct({ url: requestUrl }),
  Schema.Struct({ ...linkedChangeRequestIdentitySchema.fields, url: requestUrl }),
])

/**
 * The Sessions a summary read covers: the most ids a caller may name, and the most Sessions a read
 * that names none returns (the most recently updated, with `truncated` when others have links).
 */
export const LINKED_CHANGE_REQUEST_SUMMARY_MAX_SESSIONS = 1000

export const linkedChangeRequestSummarySessionIdsSchema = Schema.Array(nonEmptyString).pipe(
  Schema.check(SchemaCheck.maxItems(LINKED_CHANGE_REQUEST_SUMMARY_MAX_SESSIONS)),
)
