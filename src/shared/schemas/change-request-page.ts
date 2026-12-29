/**
 * Inputs of the Pull requests page's sessionless channels (issue #702, ADR 0108). The Host decodes
 * every window argument with these in the pull request tools' module, which builds them from the
 * Schema members the main bundle hands over one by one (pull-request-tools-module-peers-live.ts),
 * so the main bundle neither holds them nor keeps all of Effect Schema. Each schema is the one
 * source of its type in `@shared/types/change-request-page`.
 */
import { Schema, SchemaCheck } from '@shared/schema'
import { MAX_LINKED_SESSION_KEYS } from '@shared/types/change-request-linked-sessions'
import type {
  ChangeRequestInvolvement,
  ChangeRequestListState,
} from '@shared/types/change-request-hosted'

/** Checks states a list can be filtered to. */
export const CHANGE_REQUEST_LIST_CHECKS = ['passing', 'failing', 'pending'] as const

const LIST_STATES = [
  'open',
  'closed',
  'merged',
  'all',
] as const satisfies readonly ChangeRequestListState[]

/**
 * `review-requested`: waiting on the person's review; `mine`: authored by or assigned to them;
 * `involved`: anything that involves them (authored, assigned, mentioned, commented, reviewing).
 */
const CHANGE_REQUEST_LIST_VIEWS = [
  'review-requested',
  'mine',
  'involved',
] as const satisfies readonly ChangeRequestInvolvement[]

/** The sections of one request a window reads that take no parameter. */
const CHANGE_REQUEST_PLAIN_SECTIONS = [
  'checks',
  'conversation',
  'detail',
  'viewed-files',
  'label-candidates',
] as const

/** The most rows one host's page of a list holds. */
export const CHANGE_REQUEST_PAGE_LIST_LIMIT = 100
const MAX_FILTER_VALUES = 20
const MAX_NAME_LENGTH = 256
const MAX_PATH_LENGTH = 4096
const MAX_CURSOR_LENGTH = 4096

function bounded(max: number) {
  return Schema.String.pipe(Schema.check(SchemaCheck.minLength(1), SchemaCheck.maxLength(max)))
}

const hostName = Schema.String.pipe(
  Schema.check(SchemaCheck.maxLength(MAX_NAME_LENGTH), SchemaCheck.pattern(/^[a-z0-9.-]+(:\d+)?$/)),
)
/** A label as a search can quote it: no quote and no line break. */
const labelName = bounded(MAX_NAME_LENGTH).pipe(Schema.check(SchemaCheck.pattern(/^[^"\r\n\t]+$/)))
/** A login, a bot (`name[bot]`) or an app (`app/name`), as a search qualifier takes it. */
const login = bounded(MAX_NAME_LENGTH).pipe(
  Schema.check(SchemaCheck.pattern(/^[A-Za-z0-9][A-Za-z0-9._\-[\]/]*$/)),
)

function values<S extends Schema.Top>(value: S) {
  return Schema.Array(value).pipe(Schema.check(SchemaCheck.maxItems(MAX_FILTER_VALUES)))
}

/** Story 36's filters; an absent one keeps every request. */
export const changeRequestPageFiltersSchema = Schema.Struct({
  /** Project paths: only requests of their repositories. */
  projectPaths: Schema.optionalKey(values(bounded(MAX_PATH_LENGTH))),
  /** Only these hosts are read. */
  hosts: Schema.optionalKey(values(hostName)),
  checks: Schema.optionalKey(Schema.Literals(CHANGE_REQUEST_LIST_CHECKS)),
  draft: Schema.optionalKey(Schema.Boolean),
  /** Requests carrying every one of these labels. */
  labels: Schema.optionalKey(values(labelName)),
  author: Schema.optionalKey(login),
})

export const changeRequestListQuerySchema = Schema.Struct({
  view: Schema.Literals(CHANGE_REQUEST_LIST_VIEWS),
  state: Schema.Literals(LIST_STATES),
  filters: changeRequestPageFiltersSchema,
  limit: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(SchemaCheck.int(), SchemaCheck.between(1, CHANGE_REQUEST_PAGE_LIST_LIMIT)),
    ),
  ),
  /** The next page of one host, with the cursor its last page answered; absent reads every host. */
  page: Schema.optionalKey(Schema.Struct({ host: hostName, cursor: bounded(MAX_CURSOR_LENGTH) })),
})

const cursor = Schema.NullOr(bounded(MAX_CURSOR_LENGTH))
/** A full or short commit id; a pinned diff names the head the person saw. */
const commit = Schema.String.pipe(Schema.check(SchemaCheck.pattern(/^[0-9a-f]{7,64}$/u)))

/** What `change-request:read` reads: a plain section's name, or a section with its parameter. */
export const changeRequestSectionRequestSchema = Schema.Union([
  Schema.Literals(CHANGE_REQUEST_PLAIN_SECTIONS),
  Schema.Struct({
    section: Schema.Literal('files'),
    cursor,
    /** The head to diff the base against; absent reads the request's current head. */
    headCommit: Schema.optionalKey(commit),
  }),
  Schema.Struct({ section: Schema.Literal('commits'), cursor }),
  Schema.Struct({
    section: Schema.Literal('patch'),
    path: bounded(MAX_PATH_LENGTH),
    previousPath: Schema.optionalKey(bounded(MAX_PATH_LENGTH)),
    headCommit: Schema.optionalKey(commit),
  }),
  Schema.Struct({ section: Schema.Literal('check-log'), checkId: bounded(MAX_NAME_LENGTH) }),
  Schema.Struct({
    section: Schema.Literal('image'),
    /** The image's address as the Markdown names it. */
    source: bounded(MAX_PATH_LENGTH).pipe(Schema.check(SchemaCheck.pattern(/^https:\/\//u))),
    /** The comment that shows it; absent for the request's description. */
    subjectId: Schema.optionalKey(bounded(MAX_NAME_LENGTH)),
  }),
  Schema.Struct({
    section: Schema.Literal('reviewer-candidates'),
    query: Schema.NullOr(bounded(MAX_NAME_LENGTH)),
  }),
])

const MAX_REQUEST_KEY_LENGTH = 512

/** The request keys `change-requests:linked-sessions` names, up to `MAX_LINKED_SESSION_KEYS`. */
export const changeRequestLinkedSessionKeysSchema = Schema.Array(
  bounded(MAX_REQUEST_KEY_LENGTH),
).pipe(Schema.check(SchemaCheck.maxItems(MAX_LINKED_SESSION_KEYS)))

/**
 * How a window reads a request, the list or the figure: `fresh` reads past the Host's 10 s cache
 * (the page's Refresh), `cached` returns the Host's last-known list without asking providers, and
 * `host` reads one host of the query while keeping the full connected set for synced-head rules.
 */
export const changeRequestReadOptionsSchema = Schema.Struct({
  fresh: Schema.optionalKey(Schema.Literal(true)),
  cached: Schema.optionalKey(Schema.Literal(true)),
  host: Schema.optionalKey(hostName),
})
