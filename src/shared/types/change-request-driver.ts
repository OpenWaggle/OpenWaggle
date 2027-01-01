import type {
  ChangeRequestMergeMethod,
  SourceControlErrorCode,
  SourceControlFailure,
  SourceControlProviderId,
  SourceControlRepositoryIdentity,
} from './change-request'
import type {
  ChangeRequestAction,
  ChangeRequestListState,
  ChangeRequestReviewVerdict,
  ChangeRequestUpdateMethod,
} from './change-request-hosted'
import type { SourceControlAttention } from './source-control'
import type { CHANGE_REQUEST_LIST_CHECKS } from '@shared/schemas/change-request-page'

/*
 * The provider-neutral change-request contract every source-control driver implements (ADR 0098).
 * These are the parts the window and the agent read: what a host can do, how a request is named,
 * and how an answer or a failure looks. The driver interface itself is a main-process port.
 */

/** A repository on a Source control host, plus a checkout of it when the caller has one. */
export interface ChangeRequestRepositoryTarget {
  readonly repository: SourceControlRepositoryIdentity
  /** A checkout of the repository. Drivers that run a provider CLI run it there. */
  readonly workingPath?: string
  /**
   * A read that prepares a write (a create's preflight, a merge's confirmation): it uses the
   * credential the write will use, never a read's fallback account (ADR 0048), and the service
   * neither serves it from its cache nor keeps its answer.
   */
  readonly preparesWrite?: boolean
  /**
   * A read no person is waiting for, such as a Change request watch's poll: a driver with a quota
   * budget sends it behind a person's reads and holds it back while the quota is in its reserve.
   */
  readonly background?: boolean
}

/** One change request: GitHub pull request number or GitLab merge request IID. */
export interface ChangeRequestTarget extends ChangeRequestRepositoryTarget {
  readonly number: number
}

/** The filters of a list beyond its state and involvement (issue #702, story 36). */
export const CHANGE_REQUEST_LIST_FILTER_NAMES = [
  'repositories',
  'draft',
  'labels',
  'author',
  'checks',
] as const
export type ChangeRequestListFilterName = (typeof CHANGE_REQUEST_LIST_FILTER_NAMES)[number]

/** What a list keeps; an absent filter keeps every request. */
export interface ChangeRequestListFilters {
  /** `owner/name` of the repositories to keep, on the list's host. */
  readonly repositories?: readonly string[]
  /** True keeps open drafts only, false leaves them out. */
  readonly draft?: boolean
  /** Keeps requests that carry every one of these labels. */
  readonly labels?: readonly string[]
  /** The author's login. */
  readonly author?: string
  readonly checks?: (typeof CHANGE_REQUEST_LIST_CHECKS)[number]
}

/** A Source control host whose provider was already decided (ADR 0048), for host-wide reads. */
export interface ChangeRequestHostTarget {
  readonly provider: SourceControlProviderId
  readonly host: string
  readonly workingPath?: string
}

/**
 * One lifecycle action. A merge, and auto-merge once enabled, are pinned to the head commit the
 * person or agent last read, so commits pushed after it never merge unseen.
 */
export type ChangeRequestActionInput =
  | {
      readonly action: 'merge'
      readonly method: ChangeRequestMergeMethod
      readonly expectedHeadCommit: string
    }
  | {
      readonly action: 'enable-auto-merge'
      readonly method: ChangeRequestMergeMethod
      readonly expectedHeadCommit: string
    }
  | { readonly action: 'update-branch'; readonly method?: ChangeRequestUpdateMethod }
  | {
      readonly action:
        | 'ready'
        | 'draft'
        | 'close'
        | 'reopen'
        | 'delete-branch'
        | 'disable-auto-merge'
    }

/** Fields of a request a person or the agent can change. At least one is present. */
export interface ChangeRequestUpdateInput {
  readonly title?: string
  readonly body?: string
  readonly baseRef?: string
}

/**
 * What one driver's host supports, as plain data so it can cross to the window, which hides what
 * a host lacks. Viewer, repository list, summary and detail are always available; every flag here
 * names an optional part of the contract.
 */
export interface ChangeRequestCapabilities {
  /** States a repository list can be filtered to. */
  readonly listStates: readonly ChangeRequestListState[]
  /** Lists the requests that involve the viewer across the whole host, not one repository. */
  readonly hostWideList: boolean
  /** Filters a host-wide list applies itself; the Host applies the others to what it answers. */
  readonly hostListFilters: readonly ChangeRequestListFilterName[]
  /** Conversation, review threads with their comments, and timeline. */
  readonly activity: boolean
  /** Checks with ids that stay the same between reads of one head. */
  readonly checks: boolean
  /**
   * Each listed request's summary says how its checks stand (`checksState`), so a list can be
   * filtered by them. A host whose list carries no rollup answers `unknown` on every row.
   */
  readonly listChecks: boolean
  readonly checkLogs: boolean
  readonly rerunChecks: boolean
  /**
   * A person can approve the head's workflow runs that wait for a maintainer (a fork's, say), so
   * they run. Only a window offers it; the agent never approves a run. Every driver declares it,
   * but a Host from before it sends no such key, so a window reads it as optional
   * (`use-change-request-abilities.ts`) and offers no approval then.
   */
  readonly approveWorkflowRuns: boolean
  /** Changed files with line counts, and one file's patch. */
  readonly diff: boolean
  /**
   * The changed files and a file's patch of the base against a named head commit, not only the
   * current head, so a page pinned to the head the person saw keeps showing that diff (story 43).
   */
  readonly diffAtCommit: boolean
  /** An image a description or comment shows, fetched by the Host (ADR 0108). */
  readonly images: boolean
  /** The request's commits with their authors, times and checks. */
  readonly commits: boolean
  /** Both sides of one changed file. */
  readonly fileContents: boolean
  /** Viewed-file marks are kept by the host; without it the window hides the Viewed boxes. */
  readonly viewedFilesOnHost: boolean
  readonly viewerPermissions: boolean
  /** Lifecycle actions. `enable-auto-merge` and `disable-auto-merge` stand for auto-merge. */
  readonly actions: readonly ChangeRequestAction[]
  readonly mergeMethods: readonly ChangeRequestMergeMethod[]
  readonly updateBranchMethods: readonly ChangeRequestUpdateMethod[]
  /** Title and description. */
  readonly edit: boolean
  /** An edit may also move the request to another base branch; needs `edit`. */
  readonly editBase: boolean
  readonly comment: boolean
  readonly editComment: boolean
  readonly threadReplies: boolean
  readonly resolveThreads: boolean
  readonly reactions: boolean
  /** Verdicts a review can be submitted with; empty when the host takes no reviews here. */
  readonly reviewVerdicts: readonly ChangeRequestReviewVerdict[]
  /** A submitted review can carry comments on diff lines. */
  readonly lineComments: boolean
  readonly reviewers: boolean
  readonly labels: boolean
  readonly create: boolean
  /** A request can be created as, and turned back into, a draft. */
  readonly draftRequests: boolean
  readonly checkout: boolean
  readonly defaultBranch: boolean
  /** Finds the request of one of the repository's branches, open or the latest of any state. */
  readonly branchLookup: boolean
  /** Finds the repository a fork came from and requests opened from a fork's branch. */
  readonly forkLookups: boolean
  /** The host pushes "this request changed", so readers need not poll as often. */
  readonly liveEvents: boolean
  /** Lists the repositories the viewer can reach on the host, for the clone picker (#702 story 67). */
  readonly hostRepositoryList: boolean
  /** The host can list owners and create a new repository from OpenWaggle (#702 story 68). */
  readonly createRepository: boolean
}

/** A host that offers nothing beyond the always-available reads. */
export const NO_CHANGE_REQUEST_CAPABILITIES: ChangeRequestCapabilities = {
  listStates: [],
  hostWideList: false,
  hostListFilters: [],
  activity: false,
  checks: false,
  listChecks: false,
  checkLogs: false,
  rerunChecks: false,
  approveWorkflowRuns: false,
  diff: false,
  diffAtCommit: false,
  images: false,
  commits: false,
  fileContents: false,
  viewedFilesOnHost: false,
  viewerPermissions: false,
  actions: [],
  mergeMethods: [],
  updateBranchMethods: [],
  edit: false,
  editBase: false,
  comment: false,
  editComment: false,
  threadReplies: false,
  resolveThreads: false,
  reactions: false,
  reviewVerdicts: [],
  lineComments: false,
  reviewers: false,
  labels: false,
  create: false,
  draftRequests: false,
  checkout: false,
  defaultBranch: false,
  branchLookup: false,
  forkLookups: false,
  liveEvents: false,
  hostRepositoryList: false,
  createRepository: false,
}

/** Failure codes of the contract: the CLI-era codes plus what a direct API call can answer. */
export type ChangeRequestFailureCode =
  | SourceControlErrorCode
  /** The driver for this provider does not offer the operation, or no driver exists. */
  | 'unsupported'
  /** The account can see the request but may not do this. */
  | 'forbidden'
  /** A thread, comment, check or file the call named does not exist. */
  | 'not-found'
  | 'rate-limited'
  /** The request's head moved since the caller read it, so a pinned write was refused. */
  | 'head-moved'
  /** The host understood the call and refused it, such as a merge its rules block; `message` says why. */
  | 'rejected'

export interface ChangeRequestFailure {
  readonly ok: false
  readonly code: ChangeRequestFailureCode
  readonly message: string
  /** What the person can do to fix it, when the failure has a known remedy. */
  readonly attention?: SourceControlAttention
  /** Epoch milliseconds after which a rate-limited call may be tried again. */
  readonly retryAt?: number
}

export interface ChangeRequestValue<T> {
  readonly ok: true
  readonly value: T
  /** The Provider account the driver acted as, when it knows. */
  readonly account?: string
  /**
   * A sentence the person and the agent read beside a success, when the host did the write but
   * not as asked: TanStack Source holding a comment for a maintainer to review, a create that
   * found the head's request open after a refusal or a lost answer, or GitLab's rebase that has
   * only started.
   */
  readonly notice?: string
  /**
   * A create that found the head's open request instead: after the host refused it as one exists
   * (`refusal`, so this create opened nothing), or after its answer was lost (`lost-answer`, so the
   * request may be the one this create opened).
   */
  readonly foundAfter?: 'refusal' | 'lost-answer'
}

/** Every driver and service answer: a value or a typed failure. Nothing throws. */
export type ChangeRequestOutcome<T> = ChangeRequestValue<T> | ChangeRequestFailure

const LEGACY_FAILURE_CODES: ReadonlySet<ChangeRequestFailureCode> = new Set([
  'cli-missing',
  'not-authenticated',
  'no-change-request',
  'cancelled',
  'invalid-target',
  'unknown',
] satisfies readonly SourceControlErrorCode[])

function isLegacyFailureCode(code: ChangeRequestFailureCode): code is SourceControlErrorCode {
  return LEGACY_FAILURE_CODES.has(code)
}

/** A contract failure in the CLI-era shape older callers and IPC schemas accept. */
export function toSourceControlFailure(failure: ChangeRequestFailure) {
  const value: SourceControlFailure = {
    ok: false,
    code: isLegacyFailureCode(failure.code) ? failure.code : 'unknown',
    message: failure.message,
    ...(failure.attention === undefined ? {} : { attention: failure.attention }),
  }
  return value
}
