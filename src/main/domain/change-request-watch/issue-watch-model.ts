import { Schema } from '@shared/schema'
import { CommentSchema, decodeJson, ReadsFailedSchema } from './watch-model'

/*
 * What a watch of a Linked issue remembers between reads (glossary: Change request watch, extended
 * to issues), as the Host stores it in `state_json` and `pending_json` of `session_issue_watches`.
 * Only the watch's own code reads them, and it loads with the change-request module on first use,
 * so these schemas use only the Schema members the main bundle hands that module.
 */

const nullableString = Schema.NullOr(Schema.String)

/** What the watch has seen and reported of the issue, so it never reports a change twice. */
const IssueWatchStateSchema = Schema.Struct({
  /** The login the Session acts as: its own comments wake nothing. */
  viewer: nullableString,
  /** The issue's state at the last read: `open` or `closed`. */
  state: Schema.String,
  /** Label names at the last read. */
  labels: Schema.Array(Schema.String),
  /** Assignee logins at the last read. */
  assignees: Schema.Array(Schema.String),
  /** Whether the comments were read once: those then are not news. */
  commentsRead: Schema.Boolean,
  /** The newest comment time seen, and the ids seen at exactly that time. */
  commentsAfter: nullableString,
  commentIdsAtCursor: Schema.Array(Schema.String),
  /** The provider's last update time; comments are read again only when it moves. */
  updatedAt: nullableString,
})
export type IssueWatchState = typeof IssueWatchStateSchema.Type

/** The issue closed since the last message; `reason` is the host's (`completed`, `not-planned`). */
const IssueClosedSchema = Schema.Struct({
  kind: Schema.Literal('issue-closed'),
  reason: nullableString,
})

const IssueReopenedSchema = Schema.Struct({ kind: Schema.Literal('issue-reopened') })

const LabelsChangedSchema = Schema.Struct({
  kind: Schema.Literal('labels-changed'),
  added: Schema.Array(Schema.String),
  removed: Schema.Array(Schema.String),
})

const AssigneesChangedSchema = Schema.Struct({
  kind: Schema.Literal('assignees-changed'),
  added: Schema.Array(Schema.String),
  removed: Schema.Array(Schema.String),
})

const IssueWatchChangeSchema = Schema.Union([
  CommentSchema,
  IssueClosedSchema,
  IssueReopenedSchema,
  LabelsChangedSchema,
  AssigneesChangedSchema,
  ReadsFailedSchema,
])
export type IssueWatchChange = typeof IssueWatchChangeSchema.Type
export type IssueClosedChange = typeof IssueClosedSchema.Type
export type LabelsChange = typeof LabelsChangedSchema.Type
export type AssigneesChange = typeof AssigneesChangedSchema.Type

/** The changes found since the last delivered wake, oldest first. */
const IssueWatchPendingSchema = Schema.Struct({
  changes: Schema.Array(IssueWatchChangeSchema),
  /** Comments left out once the pending list held its most. */
  omittedComments: Schema.Number,
})
export type IssueWatchPending = typeof IssueWatchPendingSchema.Type

export const EMPTY_ISSUE_PENDING: IssueWatchPending = { changes: [], omittedComments: 0 }

/** A stored state, or null for none (the first read sets it) or one a later version wrote. */
export function decodeIssueWatchState(json: string | null) {
  return decodeJson(IssueWatchStateSchema, json)
}

/** Stored pending changes, or null when there are none or they cannot be read. */
export function decodeIssueWatchPending(json: string | null) {
  return decodeJson(IssueWatchPendingSchema, json)
}
