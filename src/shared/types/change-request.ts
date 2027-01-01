import type { SchemaType } from '@shared/schema'
import type { changeRequestPreflightPayloadSchema } from '@shared/schemas/git-requests'
import type { mergeChangeRequestPayloadSchema } from '@shared/schemas/git-session-outputs'
import type { SourceControlAttention, SourceControlCli } from './source-control'

export const SOURCE_CONTROL_PROVIDER_IDS = ['github', 'gitlab', 'tanstack-source'] as const
export type SourceControlProviderId = (typeof SOURCE_CONTROL_PROVIDER_IDS)[number]

/**
 * The providers and `unsupported`, a host's choices (`SourceControlHostChoice`). Written out, not
 * spread from the providers: a top-level spread is code the module runs as it loads, which kept
 * `source-control.ts` and its sign-in commands in the window's first load, where nothing reads
 * them. The type keeps the list equal to the providers'.
 */
export const SOURCE_CONTROL_HOST_CHOICES = [
  'github',
  'gitlab',
  'tanstack-source',
  'unsupported',
] as const satisfies readonly [...typeof SOURCE_CONTROL_PROVIDER_IDS, 'unsupported']

/** Each provider's name as a person reads it. */
export const SOURCE_CONTROL_PROVIDER_NAMES = {
  github: 'GitHub',
  gitlab: 'GitLab',
  'tanstack-source': 'TanStack Source',
} as const satisfies Record<SourceControlProviderId, string>

/** Each provider's CLI: `gh`, `glab`, and TanStack Source's `src`. */
export const SOURCE_CONTROL_PROVIDER_CLIS = {
  github: 'gh',
  gitlab: 'glab',
  'tanstack-source': 'src',
} as const satisfies Record<SourceControlProviderId, SourceControlCli>

export interface SourceControlProviderInfo {
  readonly id: SourceControlProviderId
  readonly host: string
}

/**
 * Repository identity resolved from the Git remote topology before invoking a provider CLI.
 *
 * Provider adapters bind every repository-scoped command to this exact host and path. Keeping
 * the identity explicit prevents ambient gh/glab defaults from silently selecting another repo.
 */
export interface SourceControlRepositoryIdentity {
  readonly provider: SourceControlProviderId
  /** Web/API authority, including a non-default HTTPS port when the remote provides one. */
  readonly host: string
  /** GitHub owner or full GitLab namespace (including nested groups). */
  readonly owner: string
  readonly repository: string
}

export type ChangeRequestState = 'open' | 'merged' | 'closed' | 'draft'

/** Provider-neutral change request (GitHub PR / GitLab MR). */
export interface VcsChangeRequest {
  readonly title: string
  readonly url: string
  readonly baseRef: string
  readonly headRef: string
  readonly state: ChangeRequestState
}

export const CHANGE_REQUEST_MERGE_METHODS = ['merge', 'squash', 'rebase'] as const
export type ChangeRequestMergeMethod = (typeof CHANGE_REQUEST_MERGE_METHODS)[number]

export type ChangeRequestCheckStatus =
  | 'pending'
  | 'passed'
  | 'failed'
  | 'skipped'
  | 'cancelled'
  | 'unknown'

/** What a `pending` check waits on a person for (`ChangeRequestCheck.waitingOn`). */
export type ChangeRequestCheckWaitingOn =
  | { readonly kind: 'workflow-approval'; readonly author: string | null }
  | { readonly kind: 'environment-review'; readonly environment: string | null }

export interface VcsChangeRequestCheck {
  readonly name: string
  readonly status: ChangeRequestCheckStatus
  readonly url: string | null
  /** As on `ChangeRequestCheck`: a detail's check carries it so a link's counts can show it. */
  readonly waitingOn?: ChangeRequestCheckWaitingOn
}

export interface VcsChangeRequestFile {
  readonly path: string
  readonly additions: number
  readonly deletions: number
}

export type ChangeRequestReviewDecision =
  | 'approved'
  | 'changes-requested'
  | 'review-required'
  | 'none'
  | 'unknown'

export type ChangeRequestMergeability = 'mergeable' | 'conflicting' | 'blocked' | 'unknown'

export interface ChangeRequestMergeAvailability {
  readonly allowed: boolean
  readonly reason: string | null
  readonly methods: readonly ChangeRequestMergeMethod[]
}

/** Provider-neutral, bounded lifecycle detail shown by the in-app request inspector. */
export interface VcsChangeRequestDetails extends VcsChangeRequest {
  /** Provider-local immutable display reference (GitHub number / GitLab IID). */
  readonly reference: string
  /** Exact head commit used to make merge confirmation safe against a moving branch. */
  readonly headCommit: string | null
  readonly author: string | null
  readonly changedFiles: number | null
  readonly additions: number | null
  readonly deletions: number | null
  readonly files: readonly VcsChangeRequestFile[]
  readonly checks: readonly VcsChangeRequestCheck[]
  readonly reviewDecision: ChangeRequestReviewDecision
  readonly mergeability: ChangeRequestMergeability
  readonly commentsCount: number | null
  readonly reviewsCount: number | null
  readonly reviewThreadsCount: number | null
  readonly unresolvedReviewThreadsCount: number | null
  readonly merge: ChangeRequestMergeAvailability
}

export interface SourceControlAuthStatus {
  readonly authenticated: boolean
  readonly account: string | null
  readonly host: string | null
}

export const SOURCE_CONTROL_ERROR_CODES = [
  'cli-missing',
  'not-authenticated',
  'no-change-request',
  'cancelled',
  'invalid-target',
  'unknown',
] as const

export type SourceControlErrorCode = (typeof SOURCE_CONTROL_ERROR_CODES)[number]

export interface SourceControlFailure {
  readonly ok: false
  readonly code: SourceControlErrorCode
  readonly message: string
  /** What the user can do to fix it, when the failure has a known remedy. */
  readonly attention?: SourceControlAttention
}

export interface SourceControlAuthSuccess {
  readonly ok: true
  readonly status: SourceControlAuthStatus
}

export type SourceControlAuthResult = SourceControlAuthSuccess | SourceControlFailure

export interface OpenChangeRequestPayload {
  readonly headRef: string
  /** GitHub owner/namespace receiving the pushed head, needed for fork-safe identity. */
  readonly headOwner?: string
  /** Full GitLab source project path, or GitHub fork path used by the REST fallback. */
  readonly headRepository?: string
  /** Omitted when the provider should use its configured default branch. */
  readonly baseRef?: string
  readonly title: string
  readonly body?: string
  readonly draft?: boolean
  /**
   * Base repository approved during the stacked-action destination preflight.
   *
   * This is produced by main from validated Git remotes; renderer payload schemas do not accept
   * it. Carrying it through the mutation keeps PR/MR creation pinned if CLI defaults or local Git
   * configuration change after the user confirms the action.
   */
  readonly targetRepository?: SourceControlRepositoryIdentity
}

/** Read-only composer planning input; mutation still uses the stacked Git action contract. */
export type ChangeRequestPreflightPayload = SchemaType<typeof changeRequestPreflightPayloadSchema>

export interface ChangeRequestSuccess {
  readonly ok: true
  readonly changeRequest: VcsChangeRequest
}

export type ChangeRequestResult = ChangeRequestSuccess | SourceControlFailure

/**
 * A request in a repository's list. `author` (the author's login) came after the list itself, so a
 * window reading an older Session Host gets none, and the gh and glab adapters leave it out.
 */
export interface ListedChangeRequest extends VcsChangeRequest {
  readonly author?: string | null
}

export interface ChangeRequestListSuccess {
  readonly ok: true
  readonly changeRequests: readonly ListedChangeRequest[]
}

export type ChangeRequestListResult = ChangeRequestListSuccess | SourceControlFailure

export interface ChangeRequestDetailsSuccess {
  readonly ok: true
  readonly changeRequest: VcsChangeRequestDetails
}

export type ChangeRequestDetailsResult = ChangeRequestDetailsSuccess | SourceControlFailure

/** Session-bound snapshot consumed by the in-app PR/MR inspector. */
export interface ChangeRequestPanelSnapshot {
  readonly provider: SourceControlProviderInfo
  readonly currentRef: string | null
  readonly changeRequests: readonly VcsChangeRequest[]
  readonly selected: VcsChangeRequestDetails
  /** Provider account that read the request, when the CLI reports one. */
  readonly account: string | null
}

export interface ChangeRequestPanelSuccess {
  readonly ok: true
  readonly snapshot: ChangeRequestPanelSnapshot
}

export type ChangeRequestPanelResult = ChangeRequestPanelSuccess | SourceControlFailure

export type MergeChangeRequestPayload = SchemaType<typeof mergeChangeRequestPayloadSchema>

export interface MergeChangeRequestSuccess {
  readonly ok: true
  readonly changeRequest: VcsChangeRequestDetails
}

export type MergeChangeRequestResult = MergeChangeRequestSuccess | SourceControlFailure

/** What the window shows in the merge confirmation before the Host merges. */
export interface ChangeRequestMergeCandidate {
  readonly provider: SourceControlProviderId
  /** Provider account the merge will run as, when known. */
  readonly account: string | null
  readonly title: string
  readonly headRef: string
  readonly baseRef: string
}

export type ChangeRequestMergeCandidateResult =
  | { readonly ok: true; readonly candidate: ChangeRequestMergeCandidate }
  | SourceControlFailure

export interface ChangeRequestCheckoutSuccess {
  readonly ok: true
  readonly reference: string
}

/** Result of checking a change request out into a working tree / Session worktree. */
export type ChangeRequestCheckoutResult = ChangeRequestCheckoutSuccess | SourceControlFailure

/** One local PR/MR template discovered in the repository. */
export interface ChangeRequestTemplate {
  /** Human-friendly display name (e.g. "Default", "Bug fix"). */
  readonly name: string
  /** Repository-relative POSIX path (e.g. ".github/pull_request_template.md"). */
  readonly path: string
  /** Trimmed template body, bounded to 64 KiB. */
  readonly body: string
  /** True when this template is the canonical default for the repository/provider. */
  readonly isDefault?: boolean
}

/** One bounded PR/commit writing-convention excerpt from a repository file. */
export interface ChangeRequestWritingConventionNote {
  /** Repository-relative POSIX path (e.g. "CONTRIBUTING.md", "AGENTS.md"). */
  readonly source: string
  /** Short, bounded guidance text extracted from that file. */
  readonly summary: string
}

/** Local repository writing conventions relevant to PR/MR titles and descriptions. */
export interface ChangeRequestWritingConventions {
  /** Detected commit/PR title convention, when present. */
  readonly titleStyle?: 'conventional-commits'
  /** Repository-relative file path that established the title convention. */
  readonly titleStyleSource?: string
  /** Bounded PR/title/body guidance notes from CONTRIBUTING.md / AGENTS.md. */
  readonly guidance: readonly ChangeRequestWritingConventionNote[]
}

/** Read-only provider and browser readiness for the change-request composer. */
export interface ChangeRequestPreflightResult {
  readonly provider: SourceControlProviderInfo | null
  readonly readiness: SourceControlAuthResult
  readonly browserUrl: string | null
  /** Exact collision-free head ref the mutation will use. */
  readonly plannedHeadRef: string
  /** Discovered local PR/MR templates for the repository, when any exist. */
  readonly templates?: readonly ChangeRequestTemplate[]
  /** Discovered local PR/MR writing conventions for the repository, when any exist. */
  readonly writingConventions?: ChangeRequestWritingConventions
}
