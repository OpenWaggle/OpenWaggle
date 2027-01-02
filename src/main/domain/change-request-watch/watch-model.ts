import { type DecodingSchema, decodeUnknownResult, Schema } from '@shared/schema'
import { isSuccess } from 'effect/Result'

/*
 * What a Change request watch remembers between reads (glossary: Change request watch), as the
 * Host stores it in `state_json` and `pending_json`. Only the watch's own code reads them, and it
 * loads with the change-request module on first use, so these schemas use only the Schema members
 * the main bundle hands that module (github-change-requests-module.ts).
 */

const nullableString = Schema.NullOr(Schema.String)

/**
 * Reads in a row a watch waits for the request to reach a push (`watch-progress.ts`), after which
 * it takes the head the host names: about five minutes, at one read each poller tick.
 */
export const WATCH_MAX_HEAD_WAITS = 10

/** What the watch has seen and reported of the request, so it never reports a change twice. */
const WatchStateSchema = Schema.Struct({
  /** The login the Session acts as: its own comments wake nothing. */
  viewer: nullableString,
  headCommit: nullableString,
  /** Whether the comments were read once: those then are not news. */
  commentsRead: Schema.Boolean,
  /** The newest comment time seen, and the ids seen at exactly that time. */
  commentsAfter: nullableString,
  commentIdsAtCursor: Schema.Array(Schema.String),
  /** Failed checks already reported on `headCommit`, by name. */
  reportedFailures: Schema.Array(Schema.String),
  /** The head whose required checks all passed, once reported. */
  passedHead: nullableString,
  conflicted: Schema.Boolean,
  /** The provider's last update time; comments are read again only when it moves. */
  updatedAt: nullableString,
  /** Reads in a row of `headCommit` that found no checks at all. */
  checklessReads: Schema.Number,
  /**
   * Delivered wakes in a row that brought a failed check, with no pass between
   * (`watch-stuck-checks.ts`). A state stored before the count existed has none, and counts 0.
   */
  failedCheckWakes: Schema.optionalKey(Schema.Number),
  /**
   * Reads in a row that found the head branch ahead of the request, or checks of another head,
   * and so reported nothing about checks. A state stored before the count existed has none.
   */
  headWaits: Schema.optionalKey(Schema.Number),
  /** When the first of `checklessReads` was, in epoch milliseconds. Absent in older states. */
  checklessSince: Schema.optionalKey(Schema.Number),
  /** Some read found checks on this request: a head with none is then news. */
  checksSeen: Schema.optionalKey(Schema.Boolean),
  /** The watch said no checks started on `headCommit`. */
  noChecksTold: Schema.optionalKey(Schema.Boolean),
  /** Checks named on `headCommit` as waiting on a person, by name. Absent in older states. */
  reportedWaits: Schema.optionalKey(Schema.Array(Schema.String)),
})
export type WatchState = typeof WatchStateSchema.Type

const CheckFailedSchema = Schema.Struct({
  kind: Schema.Literal('check-failed'),
  name: Schema.String,
  url: nullableString,
  headCommit: nullableString,
  /** The tail of the check's log, already bounded. */
  log: nullableString,
  logTruncated: Schema.Boolean,
  /** Why there is no log, when there is none. */
  logDetail: nullableString,
})

const ChecksPassedSchema = Schema.Struct({
  kind: Schema.Literal('checks-passed'),
  headCommit: nullableString,
  names: Schema.Array(Schema.String),
})

/** No checks started on a head in `WATCH_NO_CHECKS_MS`; a watch until checks ends with it. */
const NoChecksSchema = Schema.Struct({
  kind: Schema.Literal('no-checks'),
  headCommit: nullableString,
})

/** A check that waits on a person, as the message names it (`ChangeRequestCheck.waitingOn`). */
const WaitingCheckSchema = Schema.Struct({
  name: Schema.String,
  url: nullableString,
  waitingFor: Schema.Union([
    Schema.Literal('environment-review'),
    Schema.Literal('workflow-approval'),
  ]),
  environment: nullableString,
  author: nullableString,
})
export type WaitingCheckEntry = typeof WaitingCheckSchema.Type

/** Checks of `headCommit` that wait on a person, not on a runner. */
const ChecksWaitingSchema = Schema.Struct({
  kind: Schema.Literal('checks-waiting'),
  headCommit: nullableString,
  checks: Schema.Array(WaitingCheckSchema),
})

export const CommentSchema = Schema.Struct({
  kind: Schema.Literal('comment'),
  id: Schema.String,
  commentKind: Schema.String,
  author: nullableString,
  body: Schema.String,
  path: nullableString,
  line: Schema.NullOr(Schema.Number),
  url: nullableString,
  verdict: nullableString,
})

const EventSchema = Schema.Struct({
  kind: Schema.Union([
    Schema.Literal('conflicted'),
    Schema.Literal('merged'),
    Schema.Literal('closed'),
  ]),
})

export const ReadsFailedSchema = Schema.Struct({
  kind: Schema.Literal('reads-failed'),
  count: Schema.Number,
  message: Schema.String,
})

/** The checks failed in `count` wakes in a row with no pass between, so the watch stops. */
const ChecksKeepFailingSchema = Schema.Struct({
  kind: Schema.Literal('checks-keep-failing'),
  count: Schema.Number,
})

const WatchChangeSchema = Schema.Union([
  CheckFailedSchema,
  ChecksPassedSchema,
  NoChecksSchema,
  ChecksWaitingSchema,
  CommentSchema,
  EventSchema,
  ReadsFailedSchema,
  ChecksKeepFailingSchema,
])
export type WatchChange = typeof WatchChangeSchema.Type
export type CommentChange = typeof CommentSchema.Type
export type CheckFailedChange = typeof CheckFailedSchema.Type

/** The changes found since the last delivered wake, oldest first. */
const WatchPendingSchema = Schema.Struct({
  changes: Schema.Array(WatchChangeSchema),
  /** Comments left out once the pending list held its most. */
  omittedComments: Schema.Number,
})
export type WatchPending = typeof WatchPendingSchema.Type

export const EMPTY_PENDING: WatchPending = { changes: [], omittedComments: 0 }

export function decodeJson<A>(schema: DecodingSchema<A>, json: string | null) {
  if (json === null) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    return null
  }
  const decoded = decodeUnknownResult(schema, parsed)
  return isSuccess(decoded) ? decoded.success : null
}

/** A stored state, or null for none (the first read sets it) or one a later version wrote. */
export function decodeWatchState(json: string | null) {
  return decodeJson(WatchStateSchema, json)
}

/** Stored pending changes, or null when there are none or they cannot be read. */
export function decodeWatchPending(json: string | null) {
  return decodeJson(WatchPendingSchema, json)
}
