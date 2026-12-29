import type { ChangeRequestImage } from '@shared/types/change-request-page'
import type {
  IssueAssigneeCandidates,
  IssueLabelCandidates,
  IssueReactionContent,
} from '@shared/types/issue-page'
import type {
  IssueCapabilities,
  IssueCommentsPage,
  IssueDetail,
  IssueHostTarget,
  IssueInvolvement,
  IssueListFilters,
  IssueListState,
  IssueOutcome,
  IssuePage,
  IssueRepositoryTarget,
  IssueState,
  IssueStateReason,
  IssueSummary,
  IssueTarget,
  IssueTemplatesResult,
  IssueTrackerId,
  IssueViewerPermissions,
} from '@shared/types/issue-tracker'

/*
 * Issue-tracker driver port (issue #702, stories 63 to 66).
 * Kept separate from ChangeRequestDriver so built-in providers (GitHub, GitLab, TanStack Source)
 * and future extensions (such as Jira) implement one capability-flagged contract without touching
 * change-request code. Every method returns an IssueOutcome and never throws.
 */

type Outcome<T> = Promise<IssueOutcome<T>>

export interface IssueListInput {
  readonly target: IssueRepositoryTarget
  readonly state: IssueListState
  readonly limit: number
  readonly cursor?: string
  readonly filters?: IssueListFilters
}

export interface IssueHostListInput {
  readonly target: IssueHostTarget
  readonly involvement: IssueInvolvement | 'all'
  readonly state: IssueListState
  readonly limit: number
  readonly cursor?: string
  readonly filters?: IssueListFilters
}

export interface IssueCreateInput {
  readonly title: string
  readonly body?: string
  readonly labels?: readonly string[]
  readonly assignees?: readonly string[]
}

export interface IssueUpdateInput {
  readonly title?: string
  readonly body?: string
}

export interface IssueSetStateInput {
  readonly state: IssueState
  readonly stateReason?: Exclude<IssueStateReason, null>
}

export interface IssueCommentUpdateInput {
  readonly commentId: string
  readonly body: string
}

export interface IssueLabelsInput {
  readonly labels: readonly string[]
  readonly applied: boolean
}

export interface IssueAssigneesInput {
  readonly assignees: readonly string[]
  readonly assigned: boolean
}

export interface IssueReactionInput {
  /** Comment id, or undefined for the issue body itself. */
  readonly subjectId?: string
  readonly content: IssueReactionContent
  readonly reacted: boolean
}

export interface IssueTrackerDriver {
  /** Tracker id (e.g. `'github'`, `'gitlab'`, `'tanstack-source'`, or an extension's id). */
  readonly id: IssueTrackerId
  readonly capabilities: IssueCapabilities
  /** False when every read should bypass the shared read cache. Cached by default. */
  readonly cachesReads?: boolean

  readonly list: (input: IssueListInput) => Outcome<IssuePage>
  readonly detail: (target: IssueTarget) => Outcome<IssueDetail>

  /** `hostWideList` */
  readonly listInvolvingViewer?: (input: IssueHostListInput) => Outcome<IssuePage>
  /** `comments` */
  readonly comments?: (target: IssueTarget, cursor: string | null) => Outcome<IssueCommentsPage>
  /** `viewerPermissions` */
  readonly permissions?: (target: IssueTarget) => Outcome<IssueViewerPermissions>
  /** `create` */
  readonly create?: (
    target: IssueRepositoryTarget,
    input: IssueCreateInput,
  ) => Outcome<IssueSummary>
  /** `edit` */
  readonly update?: (target: IssueTarget, input: IssueUpdateInput) => Outcome<IssueDetail | null>
  /** `editState` */
  readonly setState?: (
    target: IssueTarget,
    input: IssueSetStateInput,
  ) => Outcome<IssueDetail | null>
  /** `comments` */
  readonly comment?: (target: IssueTarget, body: string) => Outcome<null>
  /** `editComment` */
  readonly updateComment?: (target: IssueTarget, input: IssueCommentUpdateInput) => Outcome<null>
  /** `labels` */
  readonly setLabels?: (target: IssueTarget, input: IssueLabelsInput) => Outcome<null>
  /** `labels` */
  readonly labelCandidates?: (target: IssueRepositoryTarget) => Outcome<IssueLabelCandidates>
  /** `assignees` */
  readonly setAssignees?: (target: IssueTarget, input: IssueAssigneesInput) => Outcome<null>
  /** `assignees` */
  readonly assigneeCandidates?: (target: IssueRepositoryTarget) => Outcome<IssueAssigneeCandidates>
  /** `reactions` */
  readonly setReaction?: (target: IssueTarget, input: IssueReactionInput) => Outcome<null>
  /** `templates` */
  readonly templates?: (target: IssueRepositoryTarget) => Outcome<IssueTemplatesResult>
  /** `images` */
  readonly image?: (
    target: IssueTarget,
    input: { readonly source: string; readonly subjectId: string | null },
  ) => Outcome<ChangeRequestImage>
}
