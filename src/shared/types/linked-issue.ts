import type { SchemaType } from '@shared/schema'
import type {
  LINKED_ISSUE_SOURCES,
  linkedIssueIdentitySchema,
  linkedIssueSnapshotSchema,
  linkedIssueTargetSchema,
} from '@shared/schemas/linked-issue'
import type { SessionId } from './brand'
import type { IssueWatch } from './change-request-watch'
import type { IssueTrackerId } from './issue-tracker'

/** Maximum active (non-dismissed) linked issues per Session. */
export const MAX_SESSION_ISSUE_LINKS = 50

/** Maximum Sessions covered by one summary read. */
export const LINKED_ISSUE_SUMMARY_MAX_SESSIONS = 1000

export type LinkedIssueSource = (typeof LINKED_ISSUE_SOURCES)[number]
export type LinkedIssueIdentity = SchemaType<typeof linkedIssueIdentitySchema>
export type LinkedIssueSnapshot = SchemaType<typeof linkedIssueSnapshotSchema>
export type LinkedIssueTarget = SchemaType<typeof linkedIssueTargetSchema>

/** An issue recorded as belonging to one Session's work. */
export interface LinkedIssue {
  readonly sessionId: SessionId
  /** Stable key shared across every Session linked to the same issue. */
  readonly key: string
  readonly identity: LinkedIssueIdentity
  readonly source: LinkedIssueSource
  /** Epoch milliseconds. */
  readonly linkedAt: number
  readonly snapshot: LinkedIssueSnapshot | null
  /** The Session's watch of this issue, or null when it watches none (glossary: Change request watch). */
  readonly watch: IssueWatch | null
}

/** Compact summary of one linked issue for sidebar rows and hover cards. */
export interface LinkedIssueGlyph {
  readonly key: string
  readonly url: string
  readonly tracker: IssueTrackerId | null
  readonly repository: string | null
  readonly number: number | null
  readonly title: string | null
  readonly state: LinkedIssueSnapshot['state']
  readonly stateReason: LinkedIssueSnapshot['stateReason']
  readonly commentCount: number | null
}

/** One Session's linked issues for many-Session sidebar reads. */
export interface SessionLinkedIssueSummary {
  readonly sessionId: SessionId
  /** Oldest link first; never empty. */
  readonly issues: readonly LinkedIssueGlyph[]
  /** Key of the main issue shown when a row summarizes issues. */
  readonly mainKey: string
}

export interface LinkedIssueSummaries {
  readonly summaries: readonly SessionLinkedIssueSummary[]
  readonly truncated: boolean
}

export type LinkIssueRefusal = 'invalid-url' | 'session-not-found' | 'limit-reached'

export type LinkIssueResult =
  | { readonly status: 'linked'; readonly link: LinkedIssue }
  | { readonly status: 'unchanged'; readonly link: LinkedIssue }
  | { readonly status: 'dismissed' }
  | {
      readonly status: 'refused'
      readonly reason: LinkIssueRefusal
      readonly message: string
    }

export type UnlinkIssueResult = { readonly status: 'unlinked' } | { readonly status: 'not-linked' }

/**
 * Why an issue watch did not start: the link was refused, or the issue is on a tracker OpenWaggle
 * reads for watches only through GitHub, GitLab or TanStack Source.
 */
export type IssueWatchRefusal = LinkIssueRefusal | 'not-watchable'

/** What `change-request-watch:start` answers for an issue's address. */
export type StartIssueWatchResult =
  /** `started` is a new watch, `unchanged` the same one again. */
  | {
      readonly status: 'started' | 'unchanged'
      readonly link: LinkedIssue
      readonly watch: IssueWatch
    }
  | {
      readonly status: 'refused'
      readonly reason: IssueWatchRefusal
      readonly message: string
    }

export type StopIssueWatchResult =
  | { readonly status: 'stopped' }
  | { readonly status: 'not-watched' }
