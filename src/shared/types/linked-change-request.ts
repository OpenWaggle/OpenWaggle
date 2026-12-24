import type { SchemaType } from '@shared/schema'
import type {
  LINKED_CHANGE_REQUEST_PROVIDERS,
  LINKED_CHANGE_REQUEST_SOURCES,
  linkedChangeRequestIdentitySchema,
  linkedChangeRequestSnapshotSchema,
  linkedChangeRequestTargetSchema,
} from '@shared/schemas/linked-change-request'
import type { SessionId } from './brand'
import type { ChangeRequestActivity } from './change-request-conversation'
import type { ChangeRequestOutcome } from './change-request-driver'
import type { ChangeRequestChecks } from './change-request-hosted'
import type { ChangeRequestPageSections } from './change-request-page'
import type { ChangeRequestWatch } from './change-request-watch'

/**
 * The most links a Session holds that the person has not dismissed: the Change request inspector
 * read at most 50 Outputs, so migration 101 links the newest 50 and a new link past it is refused.
 */
export const MAX_SESSION_CHANGE_REQUEST_LINKS = 50

export type LinkedChangeRequestSource = (typeof LINKED_CHANGE_REQUEST_SOURCES)[number]
export type LinkedChangeRequestProviderId = (typeof LINKED_CHANGE_REQUEST_PROVIDERS)[number]
export type LinkedChangeRequestIdentity = SchemaType<typeof linkedChangeRequestIdentitySchema>
export type LinkedChangeRequestSnapshot = SchemaType<typeof linkedChangeRequestSnapshotSchema>
/** A URL, or an identity the caller already holds; the Host reads the identity from its URL. */
export type LinkedChangeRequestTarget = SchemaType<typeof linkedChangeRequestTargetSchema>

/** A change request recorded as belonging to one Session's work (glossary: Linked change request). */
export interface LinkedChangeRequest {
  readonly sessionId: SessionId
  /** The request's stable key: the same for every Session linked to it. */
  readonly key: string
  readonly identity: LinkedChangeRequestIdentity
  readonly source: LinkedChangeRequestSource
  /** Epoch milliseconds. */
  readonly linkedAt: number
  readonly snapshot: LinkedChangeRequestSnapshot | null
  /** The Session's watch of this request, or null when it watches none (glossary: Change request watch). */
  readonly watch: ChangeRequestWatch | null
}

/** What the sidebar draws for one linked request: enough for a glyph, its colour and its mark. */
export interface LinkedChangeRequestGlyph {
  readonly key: string
  readonly url: string
  readonly provider: LinkedChangeRequestProviderId | null
  readonly number: number | null
  readonly title: string | null
  readonly state: LinkedChangeRequestSnapshot['state']
  /** Failed checks in the last snapshot, or null when the checks are not known. */
  readonly failedChecks: number | null
  readonly reviewDecision: LinkedChangeRequestSnapshot['reviewDecision']
  /** The Session's watch of this request, or null. */
  readonly watch: ChangeRequestWatch | null
}

/** One Session's linked requests, compact, for a many-Session read. */
export interface SessionLinkedChangeRequestSummary {
  readonly sessionId: SessionId
  /** Oldest link first; never empty, since a Session with no links has no summary. */
  readonly requests: readonly LinkedChangeRequestGlyph[]
  /**
   * The key of the request a sidebar row shows for the Session: one still open (or not read yet)
   * before a merged or closed one, then the branch's request before one the Session created, before
   * one the person linked, then the newest link.
   */
  readonly mainKey: string
  /**
   * The Session's agent works on a request whose checks are still running: it watches a request
   * not merged or closed, and the watch's last read found checks running on the head
   * (`ChangeRequestWatch.checksRunning`). It comes from the watch's own reads; nothing more is read.
   */
  readonly workingWhileChecksRun: boolean
}

/**
 * A many-Session read. A read of every Session covers at most
 * `LINKED_CHANGE_REQUEST_SUMMARY_MAX_SESSIONS` of them, the most recently updated, and says when it
 * left others out; a read of named Sessions is bounded by its ids and never truncated.
 */
export interface LinkedChangeRequestSummaries {
  readonly summaries: readonly SessionLinkedChangeRequestSummary[]
  readonly truncated: boolean
}

/** Why a link was not made, or what linking did. */
export type LinkChangeRequestResult =
  | { readonly status: 'linked'; readonly link: LinkedChangeRequest }
  | { readonly status: 'unchanged'; readonly link: LinkedChangeRequest }
  /** The person dismissed the link, and a branch lookup does not bring it back. */
  | { readonly status: 'dismissed' }
  | {
      readonly status: 'refused'
      readonly reason: LinkChangeRequestRefusal
      readonly message: string
    }

export type LinkChangeRequestRefusal = 'invalid-url' | 'session-not-found' | 'limit-reached'

export type UnlinkChangeRequestResult =
  | { readonly status: 'unlinked' }
  | { readonly status: 'not-linked' }

/** One of a Session's watches, with the request it follows. */
export interface SessionChangeRequestWatch {
  readonly sessionId: SessionId
  readonly key: string
  readonly identity: LinkedChangeRequestIdentity
  readonly watch: ChangeRequestWatch
}

/**
 * Why a watch did not start: the link was refused, the request is on a host OpenWaggle has no
 * change-request driver for, or it is already merged or closed.
 */
export type ChangeRequestWatchRefusal = LinkChangeRequestRefusal | 'not-watchable' | 'finished'

export type StartChangeRequestWatchResult =
  /** `started` is a new watch, `updated` a new end condition, `unchanged` the same one again. */
  | {
      readonly status: 'started' | 'updated' | 'unchanged'
      readonly link: LinkedChangeRequest
      readonly watch: ChangeRequestWatch
    }
  | {
      readonly status: 'refused'
      readonly reason: ChangeRequestWatchRefusal
      readonly message: string
    }

export type StopChangeRequestWatchResult =
  | { readonly status: 'stopped' }
  | { readonly status: 'not-watched' }

/**
 * What a window reads of one request by its URL (`change-request:read`), by section: the
 * inspector's two, and the Pull requests page's (`change-request-page.ts`).
 */
export interface ChangeRequestSections extends ChangeRequestPageSections {
  /** The checks on the request's head: state, URL, required flag and times of each. */
  readonly checks: ChangeRequestChecks
  /** Its conversation, review threads with their comments, and timeline. */
  readonly conversation: ChangeRequestActivity
}

export type ChangeRequestSectionName = keyof ChangeRequestSections

/** One section's answer, named so the window can tell which it got. */
export type ChangeRequestSectionRead = {
  readonly [Section in ChangeRequestSectionName]: {
    readonly section: Section
    readonly outcome: ChangeRequestOutcome<ChangeRequestSections[Section]>
  }
}[ChangeRequestSectionName]
