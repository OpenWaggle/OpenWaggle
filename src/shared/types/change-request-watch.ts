import type { SchemaType } from '@shared/schema'
import type {
  CHANGE_REQUEST_WATCH_STARTERS,
  CHANGE_REQUEST_WATCH_UNTIL,
  messageChangeRequestWatchOriginSchema,
} from '@shared/schemas/change-request-watch'

export type ChangeRequestWatchUntil = (typeof CHANGE_REQUEST_WATCH_UNTIL)[number]
export type ChangeRequestWatchStarter = (typeof CHANGE_REQUEST_WATCH_STARTERS)[number]

/** The watch whose wake delivered a user message, shown on its transcript row. */
export type MessageChangeRequestWatchOrigin = SchemaType<
  typeof messageChangeRequestWatchOriginSchema
>

export interface ChangeRequestWatchOptions {
  readonly until: ChangeRequestWatchUntil
  readonly startedBy: ChangeRequestWatchStarter
}

/** A watch as every link and summary carries it (glossary: Change request watch). */
export interface ChangeRequestWatch {
  readonly until: ChangeRequestWatchUntil
  readonly startedBy: ChangeRequestWatchStarter
  /** Epoch milliseconds; a start that changes the end condition keeps the first time. */
  readonly startedAt: number
  /** The Host's last read of the request found checks still running on its head. */
  readonly checksRunning: boolean
}

/**
 * A Session's watch of one Linked issue (glossary: Change request watch, extended to issues). The
 * agent wakes when the issue gets a comment, closes or reopens, or its labels or assignees change.
 * It has no end condition: a close is news, and the watch goes on to hear a reopen.
 */
export interface IssueWatch {
  readonly startedBy: ChangeRequestWatchStarter
  /** Epoch milliseconds. */
  readonly startedAt: number
  /** Epoch milliseconds of the Host's last read of the issue, or null before its first. */
  readonly lastReadAt: number | null
}
