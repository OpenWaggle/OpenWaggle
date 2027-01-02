import type {
  ChangeRequestCheckStatus,
  ChangeRequestCheckWaitingOn,
  ChangeRequestMergeability,
  ChangeRequestMergeMethod,
  ChangeRequestReviewDecision,
  SourceControlRepositoryIdentity,
  VcsChangeRequest,
  VcsChangeRequestDetails,
} from './change-request'

/*
 * What a driver reads about change requests, in the shape the window and the agent consume.
 * An optional field the driver did not read is absent; it never means "none".
 */

/** A person, team or bot on a Source control host. */
export interface ChangeRequestActor {
  readonly login: string
  readonly name?: string
  readonly avatarUrl?: string
  readonly isBot?: boolean
}

export interface ChangeRequestLabel {
  readonly name: string
  /** Hex colour without `#`, as the host gives it. */
  readonly color?: string
  readonly description?: string
}

/** The account a driver reads and writes as for one repository or host. */
export interface ChangeRequestViewer {
  readonly login: string
  readonly name?: string
}

export const CHANGE_REQUEST_ACTIONS = [
  'merge',
  'ready',
  'draft',
  'close',
  'reopen',
  'delete-branch',
  'update-branch',
  'enable-auto-merge',
  'disable-auto-merge',
] as const
export type ChangeRequestAction = (typeof CHANGE_REQUEST_ACTIONS)[number]

export const CHANGE_REQUEST_UPDATE_METHODS = ['merge', 'rebase'] as const
export type ChangeRequestUpdateMethod = (typeof CHANGE_REQUEST_UPDATE_METHODS)[number]

export const CHANGE_REQUEST_REVIEW_VERDICTS = ['comment', 'approve', 'request-changes'] as const
export type ChangeRequestReviewVerdict = (typeof CHANGE_REQUEST_REVIEW_VERDICTS)[number]

export const CHANGE_REQUEST_LIST_STATES = ['open', 'closed', 'merged', 'all'] as const
export type ChangeRequestListState = (typeof CHANGE_REQUEST_LIST_STATES)[number]

/** Which requests a host-wide list returns, relative to the viewer. */
export const CHANGE_REQUEST_INVOLVEMENTS = [
  'involved',
  'authored',
  'review-requested',
  'assigned',
  /** Authored by or assigned to the viewer. */
  'mine',
] as const
export type ChangeRequestInvolvement = (typeof CHANGE_REQUEST_INVOLVEMENTS)[number]

export type ChangeRequestChecksState = 'passing' | 'failing' | 'pending' | 'none' | 'unknown'

/**
 * How many of a head's checks stand each way, for a row's "7/7" (`passed` over `total`), "N failed"
 * or "running". `passed` holds checks that passed, were skipped or came back neutral; `failed` holds
 * failed, timed-out, cancelled and stale ones and a status that errored; `pending` holds queued,
 * waiting and running ones. A check in none of the three (a host's state OpenWaggle does not know)
 * is only in `total`, so the three may sum to less than `total`.
 */
export interface ChangeRequestChecksCounts {
  readonly passed: number
  readonly failed: number
  readonly pending: number
  readonly total: number
}

/** One change request as a list row or a header shows it. */
export interface ChangeRequestSummary extends VcsChangeRequest {
  readonly repository: SourceControlRepositoryIdentity
  /** GitHub pull request number or GitLab merge request IID. */
  readonly number: number
  readonly headCommit: string | null
  /** Login of the author. */
  readonly author: string | null
  readonly reviewDecision: ChangeRequestReviewDecision
  readonly mergeability: ChangeRequestMergeability
  readonly checksState: ChangeRequestChecksState
  /**
   * The head's checks by outcome, read in the list's own request. Absent when the host's list
   * cannot say (GitLab's and TanStack Source's lists, a GitHub Enterprise Server before its
   * rollup counts), when the head has no checks, and from an older Host or cache. `checksState`
   * stays the rollup either way.
   */
  readonly checksCounts?: ChangeRequestChecksCounts
  /**
   * Conversation comments the host counts in the list's own answer (GitHub `comments`, GitLab
   * `userNotesCount`, TanStack Source `comments`); a GitHub count leaves out review comments.
   * Absent when the list gives none (TanStack Source's host-wide search) and from an older Host or
   * cache. Not `commentsCount`, which a detail reads on its own.
   */
  readonly commentCount?: number
  /** ISO time of the last change on the host. */
  readonly updatedAt: string | null
  readonly labels?: readonly ChangeRequestLabel[]
}

export interface ChangeRequestAutoMerge {
  readonly enabled: boolean
  readonly method: ChangeRequestMergeMethod | null
}

/** Everything the inspector and the page's header show about one request. */
export interface ChangeRequestDetail extends VcsChangeRequestDetails, ChangeRequestSummary {
  readonly body: string | null
  readonly requestedReviewers?: readonly ChangeRequestActor[]
  readonly autoMerge?: ChangeRequestAutoMerge
  /** The base branch has commits the head lacks. */
  readonly behindBase?: boolean
  /** The commit the base branch pointed at when the host last compared it. */
  readonly baseCommit?: string | null
  /** The head is in another repository (a fork's), as the host reports it; absent when unknown. */
  readonly crossRepository?: boolean
  /** The owner or namespace of the head's repository, set when `crossRepository` is true. */
  readonly headOwner?: string
}

export interface ChangeRequestPage {
  readonly items: readonly ChangeRequestSummary[]
  /** Opaque position to pass back for the next page; null on the last page. */
  readonly nextCursor: string | null
  /** How many requests match in all, when the host says so in the same answer. */
  readonly totalCount?: number
}

/** One commit of a change request, oldest first in a page. */
export interface ChangeRequestCommit {
  readonly oid: string
  /** The first line of the commit message. */
  readonly headline: string
  /** The author as the commit names them, and their account when the host links one. */
  readonly authorName: string | null
  readonly author: ChangeRequestActor | null
  /** ISO time the commit was authored. */
  readonly authoredAt: string | null
  /** The commit's checks, rolled up; `none` when nothing reported on it. */
  readonly checksState: ChangeRequestChecksState
}

export interface ChangeRequestCommits {
  readonly commits: readonly ChangeRequestCommit[]
  /** Opaque position of the next (newer) page; null on the last page. */
  readonly nextCursor: string | null
  readonly totalCount: number | null
}

export interface ChangeRequestCheck {
  /** The host's id for this check (a check run, job or status context), stable for one head. */
  readonly id: string
  readonly name: string
  readonly status: ChangeRequestCheckStatus
  readonly url: string | null
  readonly required?: boolean
  readonly description?: string
  readonly startedAt?: string
  readonly completedAt?: string
  /**
   * Whether OpenWaggle can read this check's log, and re-run it, on this host. A check a host
   * copied from elsewhere (a GitHub check synced to TanStack Source, a commit status an outside
   * service set) has neither. The host's `checkLogs` and `rerunChecks` capabilities stay the
   * switch for the whole host; absent, the capability alone decides.
   */
  readonly hasLog?: boolean
  readonly rerunnable?: boolean
  /**
   * What a `pending` check waits for when it waits on a person, not on a runner: a maintainer to
   * approve its workflow run (a fork's or a first-time contributor's, `author` being who pushed),
   * or a reviewer of the deployment environment its job targets. Its status stays `pending`, so a
   * window that ignores the field shows it waiting, never failed. A watch does not count it as
   * running and names it once per head (`watch-check-findings.ts`). Absent for every other check.
   * No Local Session revision carries it: no client decodes a check exactly, so a revision-41
   * window ignores it and a window reading an older Host finds it absent, as for `hasLog`.
   */
  readonly waitingOn?: ChangeRequestCheckWaitingOn
  /**
   * Set by the window, never by the Host: the row of a check re-run whose new run the host does
   * not list yet. It keeps the old run's id, so its log would be the old run's.
   */
  readonly heldForRerun?: true
}

export interface ChangeRequestChecks {
  /** The head commit the checks ran on. */
  readonly headCommit: string | null
  /**
   * The commit the request's head branch points at, when the host says. A push moves it at once;
   * the host moves `headCommit` (and lists the new commit's checks) some seconds later.
   */
  readonly branchCommit?: string | null
  readonly state: ChangeRequestChecksState
  readonly checks: readonly ChangeRequestCheck[]
  /** The host holds more checks than `checks` lists; one not listed is unknown, not absent. */
  readonly truncated?: boolean
}

export interface ChangeRequestCheckLog {
  readonly checkId: string
  readonly name: string
  readonly url: string | null
  /** The last lines of the log; null when the host keeps none for this check. */
  readonly log: string | null
  readonly truncated: boolean
  /** Why there is no log, when there is none. */
  readonly detail: string | null
}

export interface ChangeRequestCheckRerun {
  readonly checkId: string
  readonly rerun: boolean
  /** Why the check was not re-run, when it was not. */
  readonly detail: string | null
}

export type ChangeRequestFileChange = 'added' | 'modified' | 'deleted' | 'renamed' | 'copied'

export interface ChangeRequestDiffFile {
  readonly path: string
  /** The path before a rename or copy. */
  readonly previousPath: string | null
  readonly change: ChangeRequestFileChange
  readonly additions: number
  readonly deletions: number
}

export interface ChangeRequestDiffFiles {
  readonly files: readonly ChangeRequestDiffFile[]
  readonly nextCursor: string | null
}

export interface ChangeRequestFilePatch {
  readonly path: string
  readonly patch: string
  /** The host withheld part or all of the patch, for example for size. */
  readonly truncated: boolean
}

export interface ChangeRequestFileContents {
  readonly path: string
  readonly previousPath: string | null
  /** Null where the file does not exist on that side. */
  readonly oldContents: string | null
  readonly newContents: string | null
}

export interface ChangeRequestViewedFile {
  readonly path: string
  readonly viewed: boolean
}

export interface ChangeRequestViewedFiles {
  readonly files: readonly ChangeRequestViewedFile[]
  /** More files exist; a file not listed is unknown, not unviewed. */
  readonly truncated: boolean
}

/** What the viewer may do to one request, read fresh before a write. */
export interface ChangeRequestViewerPermissions {
  readonly actions: readonly ChangeRequestAction[]
  readonly mergeMethods: readonly ChangeRequestMergeMethod[]
  readonly edit: boolean
  readonly comment: boolean
  readonly resolveThreads: boolean
  readonly reviewVerdicts: readonly ChangeRequestReviewVerdict[]
  readonly requestReviewers: boolean
  readonly labels: boolean
}

/** The overall state of a set of checks, as a list row shows it. */
export function changeRequestChecksState(
  checks: readonly { readonly status: ChangeRequestCheckStatus }[],
) {
  let state: ChangeRequestChecksState = checks.length === 0 ? 'none' : 'passing'
  if (checks.length > 0 && checks.every((check) => check.status === 'unknown')) state = 'unknown'
  if (checks.some((check) => check.status === 'pending')) state = 'pending'
  if (checks.some((check) => check.status === 'failed' || check.status === 'cancelled')) {
    state = 'failing'
  }
  return state
}

/** The CLI-era fields of a request, for results that cross IPC in their old shape. */
export function vcsChangeRequestOf(summary: VcsChangeRequest) {
  const request: VcsChangeRequest = {
    title: summary.title,
    url: summary.url,
    baseRef: summary.baseRef,
    headRef: summary.headRef,
    state: summary.state,
  }
  return request
}
