import type {
  ChangeRequestCheckoutSuccess,
  OpenChangeRequestPayload,
  SourceControlRepositoryIdentity,
} from '@shared/types/change-request'
import type {
  ChangeRequestActivity,
  ChangeRequestCommentUpdate,
  ChangeRequestLabelCandidates,
  ChangeRequestLabelsInput,
  ChangeRequestReactionInput,
  ChangeRequestReviewerCandidates,
  ChangeRequestReviewersInput,
  ChangeRequestReviewInput,
  ChangeRequestThreadReply,
  ChangeRequestThreadResolution,
} from '@shared/types/change-request-conversation'
import type {
  ChangeRequestActionInput,
  ChangeRequestCapabilities,
  ChangeRequestHostTarget,
  ChangeRequestListFilters,
  ChangeRequestOutcome,
  ChangeRequestRepositoryTarget,
  ChangeRequestTarget,
  ChangeRequestUpdateInput,
} from '@shared/types/change-request-driver'
import type { ChangeRequestImage } from '@shared/types/change-request-page'
import type {
  ChangeRequestCheckLog,
  ChangeRequestCheckRerun,
  ChangeRequestChecks,
  ChangeRequestCommits,
  ChangeRequestDetail,
  ChangeRequestDiffFiles,
  ChangeRequestFileContents,
  ChangeRequestFilePatch,
  ChangeRequestInvolvement,
  ChangeRequestListState,
  ChangeRequestPage,
  ChangeRequestSummary,
  ChangeRequestViewedFile,
  ChangeRequestViewedFiles,
  ChangeRequestViewer,
  ChangeRequestViewerPermissions,
} from '@shared/types/change-request-hosted'
import type {
  CreatedRepository,
  CreateRepositoryInput,
  RepositoryOwner,
} from '@shared/types/repository-publish'
import type { ForkChangeRequestHead } from './source-control-provider'

/*
 * Change-request driver port (ADR 0098). One driver per Source control provider implements it,
 * over whatever transport suits that provider. A driver gets its Provider credential elsewhere;
 * nothing here names a token. Every method answers a ChangeRequestOutcome and never throws.
 *
 * Only `viewer`, `list`, `summary` and `detail` are required. Each optional method belongs to a
 * capability flag; the change-request service turns a flag off when its method is missing and
 * answers `unsupported` for it, so a driver omits what its host cannot do.
 */

type Outcome<T> = Promise<ChangeRequestOutcome<T>>

export interface ChangeRequestListInput {
  readonly target: ChangeRequestRepositoryTarget
  readonly state: ChangeRequestListState
  readonly limit: number
  readonly cursor?: string
}

export interface ChangeRequestHostListInput {
  readonly target: ChangeRequestHostTarget
  readonly involvement: ChangeRequestInvolvement
  readonly state: ChangeRequestListState
  readonly limit: number
  readonly cursor?: string
  /** Only those the driver names in `hostListFilters`; the service passes no other. */
  readonly filters?: ChangeRequestListFilters
}

export interface ChangeRequestHostRepositoriesInput {
  readonly target: ChangeRequestHostTarget
  readonly query?: string
  readonly limit?: number
}

export interface HostRepositorySummary {
  readonly owner: string
  readonly repository: string
  readonly fullName: string
  readonly description: string | null
  readonly isPrivate: boolean
  readonly defaultBranch: string | null
  readonly updatedAt: string | null
  readonly cloneUrl: string
}

export interface ChangeRequestCheckSelection {
  /** Ids from a checks read of the same request. */
  readonly checkIds: readonly string[]
}

export interface ChangeRequestCheckLogInput extends ChangeRequestCheckSelection {
  /** How many of the log's last lines to return. */
  readonly tailLines: number
}

export interface ChangeRequestFileInput {
  readonly path: string
  readonly previousPath?: string
}

/** A change request opened from a fork, or the repository a fork came from. */
export type ChangeRequestForkParent =
  | { readonly found: true; readonly parent: SourceControlRepositoryIdentity }
  | { readonly found: false }

/** A checkout result; the checkout ran in the target's working path. */
export type ChangeRequestCheckout = Pick<ChangeRequestCheckoutSuccess, 'reference'>

export interface ChangeRequestDriver {
  /** The Source control provider this driver serves; the service's registry key. */
  readonly id: string
  readonly capabilities: ChangeRequestCapabilities
  /**
   * False when every read must go out to the host: the service then neither caches nor shares a
   * read, as the CLI drivers behaved before the service. Cached when absent.
   */
  readonly cachesReads?: boolean
  /**
   * True when every call runs a provider CLI in a checkout of the repository, so a target without
   * `workingPath` answers `invalid-target`. Absent: a request is read by repository and number.
   */
  readonly needsCheckout?: boolean

  readonly viewer: (target: ChangeRequestRepositoryTarget) => Outcome<ChangeRequestViewer>
  readonly list: (input: ChangeRequestListInput) => Outcome<ChangeRequestPage>
  readonly summary: (target: ChangeRequestTarget) => Outcome<ChangeRequestSummary>
  readonly detail: (target: ChangeRequestTarget) => Outcome<ChangeRequestDetail>

  /** `hostWideList`: requests that involve the viewer anywhere on the host. */
  readonly listInvolvingViewer?: (input: ChangeRequestHostListInput) => Outcome<ChangeRequestPage>

  /** Repositories accessible to the signed-in account (own + organizations/groups) on the host. */
  readonly listRepositories?: (
    input: ChangeRequestHostRepositoriesInput,
  ) => Outcome<readonly HostRepositorySummary[]>

  /** `activity` */
  readonly activity?: (target: ChangeRequestTarget) => Outcome<ChangeRequestActivity>

  /** `checks` */
  readonly checks?: (target: ChangeRequestTarget) => Outcome<ChangeRequestChecks>
  /** `checkLogs` */
  readonly checkLogs?: (
    target: ChangeRequestTarget,
    input: ChangeRequestCheckLogInput,
  ) => Outcome<readonly ChangeRequestCheckLog[]>
  /** `rerunChecks` */
  readonly rerunChecks?: (
    target: ChangeRequestTarget,
    input: ChangeRequestCheckSelection,
  ) => Outcome<readonly ChangeRequestCheckRerun[]>
  /**
   * `approveWorkflowRuns`: approves the head's workflow runs that wait for a maintainer, so they
   * run. Refused (`head-moved`) when the head is no longer `expectedHeadCommit`. Some runs refused
   * while others were approved is a value whose `notice` names them.
   */
  readonly approveWorkflowRuns?: (
    target: ChangeRequestTarget,
    input: { readonly expectedHeadCommit: string },
  ) => Outcome<null>

  /** `diff` */
  readonly diffFiles?: (
    target: ChangeRequestTarget,
    cursor: string | null,
  ) => Outcome<ChangeRequestDiffFiles>
  /** `diffAtCommit`: the changed files of the base against `headCommit`, one page. */
  readonly diffFilesAtCommit?: (
    target: ChangeRequestTarget,
    input: { readonly headCommit: string; readonly cursor: string | null },
  ) => Outcome<ChangeRequestDiffFiles>
  /** `diffAtCommit`: one file's patch of the base against `headCommit`. */
  readonly filePatchAtCommit?: (
    target: ChangeRequestTarget,
    input: ChangeRequestFileInput & { readonly headCommit: string },
  ) => Outcome<ChangeRequestFilePatch>
  /** `images`: one image of the description (`subjectId` null) or of a comment. */
  readonly image?: (
    target: ChangeRequestTarget,
    input: { readonly source: string; readonly subjectId: string | null },
  ) => Outcome<ChangeRequestImage>
  /** `commits`: one page of the request's commits, oldest first; `cursor` from the last page. */
  readonly commits?: (
    target: ChangeRequestTarget,
    cursor: string | null,
  ) => Outcome<ChangeRequestCommits>
  /** `diff` */
  readonly filePatch?: (
    target: ChangeRequestTarget,
    input: ChangeRequestFileInput,
  ) => Outcome<ChangeRequestFilePatch>
  /** `fileContents` */
  readonly fileContents?: (
    target: ChangeRequestTarget,
    input: ChangeRequestFileInput,
  ) => Outcome<ChangeRequestFileContents>

  /** `viewedFilesOnHost` */
  readonly viewedFiles?: (target: ChangeRequestTarget) => Outcome<ChangeRequestViewedFiles>
  /** `viewedFilesOnHost` */
  readonly setViewedFiles?: (
    target: ChangeRequestTarget,
    files: readonly ChangeRequestViewedFile[],
  ) => Outcome<null>

  /** `viewerPermissions` */
  readonly permissions?: (target: ChangeRequestTarget) => Outcome<ChangeRequestViewerPermissions>

  /**
   * `actions`, `mergeMethods`, `updateBranchMethods`. Answers the request as the host left it,
   * or null when the reply did not include it.
   */
  readonly runAction?: (
    target: ChangeRequestTarget,
    input: ChangeRequestActionInput,
  ) => Outcome<ChangeRequestDetail | null>

  /** `edit` */
  readonly update?: (target: ChangeRequestTarget, input: ChangeRequestUpdateInput) => Outcome<null>

  /** `comment` */
  readonly comment?: (target: ChangeRequestTarget, body: string) => Outcome<null>
  /** `editComment` */
  readonly updateComment?: (
    target: ChangeRequestTarget,
    input: ChangeRequestCommentUpdate,
  ) => Outcome<null>
  /** `threadReplies` */
  readonly replyToThread?: (
    target: ChangeRequestTarget,
    input: ChangeRequestThreadReply,
  ) => Outcome<null>
  /** `resolveThreads` */
  readonly setThreadResolved?: (
    target: ChangeRequestTarget,
    input: ChangeRequestThreadResolution,
  ) => Outcome<null>
  /** `reactions` */
  readonly setReaction?: (
    target: ChangeRequestTarget,
    input: ChangeRequestReactionInput,
  ) => Outcome<null>
  /** `reviewVerdicts`, `lineComments` */
  readonly submitReview?: (
    target: ChangeRequestTarget,
    input: ChangeRequestReviewInput,
  ) => Outcome<null>

  /** `reviewers` */
  readonly reviewerCandidates?: (
    target: ChangeRequestTarget,
    query: string | null,
  ) => Outcome<ChangeRequestReviewerCandidates>
  /** `reviewers` */
  readonly setReviewers?: (
    target: ChangeRequestTarget,
    input: ChangeRequestReviewersInput,
  ) => Outcome<null>
  /** `labels` */
  readonly labelCandidates?: (target: ChangeRequestTarget) => Outcome<ChangeRequestLabelCandidates>
  /** `labels` */
  readonly setLabels?: (
    target: ChangeRequestTarget,
    input: ChangeRequestLabelsInput,
  ) => Outcome<null>

  /** `create`; `draftRequests` when `payload.draft` is honoured. */
  readonly create?: (
    target: ChangeRequestRepositoryTarget,
    payload: OpenChangeRequestPayload,
  ) => Outcome<ChangeRequestSummary>
  /** `checkout`: checks the request out into `target.workingPath`. */
  readonly checkout?: (target: ChangeRequestTarget) => Outcome<ChangeRequestCheckout>
  /** `defaultBranch` */
  readonly defaultBranch?: (target: ChangeRequestRepositoryTarget) => Outcome<string>

  /**
   * `branchLookup`: the request whose head is `ref` in this same repository, as a Session's branch
   * badge shows it: the open one, otherwise the most recent of any state, or `no-change-request`.
   */
  readonly findForBranch?: (
    target: ChangeRequestRepositoryTarget,
    ref: string,
  ) => Outcome<ChangeRequestSummary>

  /** `forkLookups` */
  readonly forkParent?: (target: ChangeRequestRepositoryTarget) => Outcome<ChangeRequestForkParent>
  /** `forkLookups`: the open request in this repository whose head is the fork's branch. */
  readonly findForForkHead?: (
    target: ChangeRequestRepositoryTarget,
    head: ForkChangeRequestHead,
  ) => Outcome<ChangeRequestSummary>

  /**
   * `liveEvents`: calls `onChange` whenever the host says the request may have changed. Returns
   * the function that stops listening.
   */
  readonly subscribeEvents?: (target: ChangeRequestTarget, onChange: () => void) => () => void

  /** `createRepository`: accounts and organizations/groups where the viewer can create a repository. */
  readonly listRepositoryOwners?: (
    target: ChangeRequestHostTarget,
  ) => Outcome<readonly RepositoryOwner[]>
  /** `createRepository`: creates a new empty repository on the host. */
  readonly createRepository?: (
    target: ChangeRequestHostTarget,
    input: CreateRepositoryInput,
  ) => Outcome<CreatedRepository>
}
