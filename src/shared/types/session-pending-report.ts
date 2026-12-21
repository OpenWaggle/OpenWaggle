import type { SessionId } from './brand'

/**
 * A report another Session sent to this one that no model request has read yet (ADR 0030): the
 * Host delivers it on the Session's next model request, and until then the Hive panel lists it,
 * read-only, because it belongs to the sender.
 */
export interface SessionPendingReport {
  readonly reportId: string
  readonly sourceSessionId: SessionId
  /** The sending Session's title; null when that Session is gone from the catalog. */
  readonly sourceSessionTitle: string | null
  readonly content: string
  /** When the sender sent it, in epoch milliseconds. */
  readonly createdAt: number
}

/** Result of the person asking the Host to wake an idle Session to read its pending reports. */
export type WakeForPendingReportsResult =
  | { readonly status: 'started'; readonly runId: string }
  | { readonly status: 'already-running' }
  | { readonly status: 'no-pending-reports' }
  | { readonly status: 'refused'; readonly code: string; readonly reason: string }
