import type { SchemaType } from '@shared/schema'
import type {
  changeRequestListQuerySchema,
  changeRequestReadOptionsSchema,
  changeRequestSectionRequestSchema,
} from '@shared/schemas/change-request-page'
import type { SourceControlProviderId } from './change-request'
import type {
  ChangeRequestLabelCandidates,
  ChangeRequestReviewerCandidates,
} from './change-request-conversation'
import type { ChangeRequestCapabilities, ChangeRequestOutcome } from './change-request-driver'
import type {
  ChangeRequestCheckLog,
  ChangeRequestCommits,
  ChangeRequestDetail,
  ChangeRequestDiffFiles,
  ChangeRequestFilePatch,
  ChangeRequestSummary,
  ChangeRequestViewedFiles,
  ChangeRequestViewerPermissions,
} from './change-request-hosted'

/*
 * The Pull requests page's reads (glossary: Change requests page, issue #702 stories 34 to 45).
 * The window names a request by its address and a list by a view and filters, never by a Session
 * or a project path: the page is not bound to a Session (ADR 0108).
 */

/** A list's view, state and filters, and which host's next page to read. */
export type ChangeRequestListQuery = SchemaType<typeof changeRequestListQuerySchema>

/**
 * How a host was listed: across the whole host (GitHub), or through the repositories of the
 * person's projects on it (a host whose driver cannot search the host).
 */
export type ChangeRequestListScope = 'host' | 'projects'

/** A list row: the request and the project here whose repository it is. */
export interface ChangeRequestPageRow extends ChangeRequestSummary {
  /** Null when no project here has the repository: the row reads and reviews, nothing more. */
  readonly projectPath: string | null
  /**
   * Whether the matched project's `origin` remote names this repository; absent when `projectPath`
   * is null or from an older Host (where a non-null `projectPath` was always an `origin` match).
   */
  readonly projectMatchedByOrigin?: boolean
}

export interface ChangeRequestHostRows {
  /** Newest-updated first; each row carries what a list row shows, so it needs no read of its own. */
  readonly items: readonly ChangeRequestPageRow[]
  /** Pass it back with this host in `page` for the next rows; null on the last page. */
  readonly nextCursor: string | null
}

/**
 * What a host's driver can list, for the page to offer only that (ADR 0109): the states it lists,
 * whether it lists across the host, the filters it applies itself in a host-wide list, and whether
 * its rows say how their checks stand and its requests have drafts and labels at all, which is
 * what a filter chip needs to be of use (the Host applies every filter to the rows it read,
 * whatever the driver filters itself).
 */
export type ChangeRequestListCapabilities = Pick<
  ChangeRequestCapabilities,
  'listStates' | 'hostWideList' | 'hostListFilters' | 'draftRequests' | 'labels'
> & {
  /**
   * The host's rows say how their checks stand (the driver's `listChecks`), so the Checks filter
   * can keep some. Not whether a request's Checks tab works: that is the driver's `checks`.
   */
  readonly checks: boolean
}

/** One host's part of a list: its rows, or why it could not be read. One host never fails another. */
export interface ChangeRequestHostList {
  readonly provider: SourceControlProviderId
  readonly host: string
  readonly scope: ChangeRequestListScope
  /** Null when OpenWaggle has no driver for the host, or its support did not load. */
  readonly capabilities: ChangeRequestListCapabilities | null
  readonly outcome: ChangeRequestOutcome<ChangeRequestHostRows>
}

/** `change-requests:list`: every host's part, or only the one host whose next page was asked. */
export interface ChangeRequestPageList {
  readonly hosts: readonly ChangeRequestHostList[]
  /** Epoch milliseconds when a `{ cached: true }` snapshot was saved; absent on live reads. */
  readonly cachedAt?: number
}

/** One host's open requests that wait on the person's review. */
export interface ChangeRequestHostFigure {
  readonly provider: SourceControlProviderId
  readonly host: string
  readonly outcome: ChangeRequestOutcome<{ readonly count: number; readonly capped: boolean }>
}

/**
 * `change-requests:figure`: the Sidebar's number of open requests waiting on the person's review,
 * summed over the hosts that answered. `capped` means at least that many ("20+").
 */
export interface ChangeRequestReviewFigure {
  readonly count: number
  readonly capped: boolean
  readonly hosts: readonly ChangeRequestHostFigure[]
}

/** The page's detail of one request: the request, what the person may do, what the host can do. */
export interface ChangeRequestPageDetail {
  readonly detail: ChangeRequestDetail
  /** Null when the host keeps no permissions or they could not be read; the screen then asks. */
  readonly permissions: ChangeRequestViewerPermissions | null
  readonly capabilities: ChangeRequestCapabilities
  /** The project here whose repository this is, or null: "Work on this" is refused then. */
  readonly projectPath: string | null
}

/** Every section a window reads of one request by its address (`change-request:read`). */
export interface ChangeRequestPageSections {
  readonly detail: ChangeRequestPageDetail
  /** One page of changed files; `cursor` comes from the previous page. */
  readonly files: ChangeRequestDiffFiles
  /** One file's patch. */
  readonly patch: ChangeRequestFilePatch
  /** One page of commits, oldest first, each with its checks. */
  readonly commits: ChangeRequestCommits
  /** The redacted tail of one check's log. */
  readonly 'check-log': ChangeRequestCheckLog
  /** Which files the person marked viewed on the host. */
  readonly 'viewed-files': ChangeRequestViewedFiles
  readonly 'reviewer-candidates': ChangeRequestReviewerCandidates
  readonly 'label-candidates': ChangeRequestLabelCandidates
  /** One image of the description or a comment, fetched by the Host (ADR 0108). */
  readonly image: ChangeRequestImage
}

/**
 * Why the Host did not fetch an image. The screen then shows the image's alt text with a link to
 * the provider's page.
 * - `not-in-item`: the description or comment does not show this image.
 * - `host-not-allowed`: the image, or a redirect of it, is on a host the Host does not fetch from.
 * - `not-an-image`: the bytes are not PNG, JPEG, GIF or WebP (SVG is refused).
 * - `too-large`: the image is over 5 MB.
 * - `timeout`, `fetch-failed`: the host did not answer in time, or answered an error.
 * - `unsupported`: OpenWaggle cannot fetch images from this provider.
 */
export type ChangeRequestImageRefusal =
  | 'not-in-item'
  | 'host-not-allowed'
  | 'not-an-image'
  | 'too-large'
  | 'timeout'
  | 'fetch-failed'
  | 'unsupported'

export type ChangeRequestImage =
  | {
      readonly status: 'image'
      /** A `data:` URL the window's content policy allows; no signed address leaves the Host. */
      readonly dataUrl: string
      readonly mimeType: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'
      readonly bytes: number
    }
  | {
      readonly status: 'refused'
      readonly reason: ChangeRequestImageRefusal
      readonly message: string
    }

/** What `change-request:read` reads: a section's name, or the section with its parameter. */
export type ChangeRequestSectionRequest = SchemaType<typeof changeRequestSectionRequestSchema>

/** `{ fresh: true }` reads past the Host's 10 s cache (`change-request:read`, the list, the figure). */
export type ChangeRequestWindowReadOptions = SchemaType<typeof changeRequestReadOptionsSchema>

/**
 * The sessionless, desktop-only Host event `change-requests-changed`: the change-request service
 * saw one request change, through a write from a window or the agent (`write`), or a read whose
 * answer differed from the one it replaced, a host event or a dropped cache (`read`). The Pull
 * requests page, the Sidebar's figure and the inspector read it again. It names a private
 * repository, so only the desktop app receives it (ADR 0108).
 */
export interface ChangeRequestsChangedEvent {
  readonly kind: 'change-requests-changed'
  /** The request's key, as `linkedChangeRequestKey` builds it. */
  readonly key: string
  /** The request's canonical web address. */
  readonly url: string
  readonly change: 'read' | 'write'
}
