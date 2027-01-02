import type {
  ChangeRequestFailure,
  ChangeRequestFailureCode,
  ChangeRequestOutcome,
} from './change-request-driver'

/*
 * The provider-neutral issue-tracker contract (issue #702, stories 63 to 66).
 * Kept distinct from the change-request contract with an open `IssueTrackerId` so an extension
 * can register a third-party tracker (such as Jira) later without changing the core types.
 */

/** Open tracker id: built-ins are `'github' | 'gitlab' | 'tanstack-source'`, extensions may register more. */
export type IssueTrackerId = string

export type IssueState = 'open' | 'closed'
export type IssueStateReason = 'completed' | 'not-planned' | 'reopened' | null
export type IssueListState = 'open' | 'closed' | 'all'
export type IssueInvolvement = 'involved' | 'authored' | 'assigned' | 'mentioned'

export const ISSUE_LIST_FILTER_NAMES = [
  'repositories',
  'labels',
  'author',
  'assignee',
  'search',
] as const
export type IssueListFilterName = (typeof ISSUE_LIST_FILTER_NAMES)[number]

/** Filters accepted by an issue list; an absent filter keeps every issue. */
export interface IssueListFilters {
  readonly repositories?: readonly string[]
  readonly labels?: readonly string[]
  readonly author?: string
  readonly assignee?: string
  readonly search?: string
}

/** A repository on an issue tracker host, plus a checkout when the caller has one. */
export interface IssueRepositoryTarget {
  readonly tracker: IssueTrackerId
  readonly host: string
  readonly owner: string
  readonly repository: string
  readonly workingPath?: string
  readonly preparesWrite?: boolean
  readonly background?: boolean
}

/** One issue in a repository, named by its tracker-local number (or GitLab IID). */
export interface IssueTarget extends IssueRepositoryTarget {
  readonly number: number
}

/** One tracker host, for host-wide lists. */
export interface IssueHostTarget {
  readonly tracker: IssueTrackerId
  readonly host: string
  readonly workingPath?: string
}

/**
 * What an issue-tracker driver supports, as plain data so the window can hide unsupported
 * controls without branching on provider ids.
 */
export interface IssueCapabilities {
  readonly listStates: readonly IssueListState[]
  readonly hostWideList: boolean
  readonly hostListFilters: readonly IssueListFilterName[]
  readonly comments: boolean
  readonly create: boolean
  readonly edit: boolean
  readonly editComment: boolean
  readonly editState: boolean
  readonly stateReasons: boolean
  readonly labels: boolean
  readonly assignees: boolean
  readonly templates: boolean
  readonly reactions: boolean
  readonly images: boolean
  readonly viewerPermissions: boolean
}

export const NO_ISSUE_CAPABILITIES: IssueCapabilities = {
  listStates: [],
  hostWideList: false,
  hostListFilters: [],
  comments: false,
  create: false,
  edit: false,
  editComment: false,
  editState: false,
  stateReasons: false,
  labels: false,
  assignees: false,
  templates: false,
  reactions: false,
  images: false,
  viewerPermissions: false,
}

export interface IssueAuthor {
  readonly login: string
  readonly name: string | null
  readonly avatarUrl: string | null
}

export interface IssueLabel {
  readonly name: string
  readonly color: string | null
  readonly description: string | null
}

export interface IssueReactionGroup {
  readonly content: string
  readonly count: number
  readonly viewerHasReacted: boolean
}

export interface IssueSummary {
  readonly tracker: IssueTrackerId
  readonly host: string
  /** `owner/name` (or full GitLab `group/subgroup/project`). */
  readonly repository: string
  readonly number: number
  readonly url: string
  readonly title: string
  readonly state: IssueState
  readonly stateReason: IssueStateReason
  readonly author: IssueAuthor | null
  readonly assignees: readonly IssueAuthor[]
  readonly labels: readonly IssueLabel[]
  readonly commentCount: number
  readonly createdAt: string
  readonly updatedAt: string
  readonly closedAt: string | null
}

/** A pull or merge request the host says will close an issue once it merges: the issue's "Fixed by". */
export interface IssueFixedBy {
  /** The request's web address, which opens it on the Pull requests tab. */
  readonly url: string
  readonly number: number
  readonly title: string
  readonly state: 'open' | 'draft' | 'merged' | 'closed'
}

export interface IssueDetail extends IssueSummary {
  readonly body: string
  readonly reactions: readonly IssueReactionGroup[]
  readonly locked: boolean
  /**
   * The requests that will close this issue, at most a handful, newest first. Left out when the
   * host has no such link to give, or when it could not be read: the detail never fails for it.
   */
  readonly fixedBy?: readonly IssueFixedBy[]
}

export interface IssueComment {
  readonly id: string
  readonly author: IssueAuthor | null
  readonly body: string
  readonly createdAt: string
  readonly updatedAt: string
  readonly url: string | null
  readonly reactions: readonly IssueReactionGroup[]
  readonly viewerCanUpdate: boolean
}

export interface IssueCommentsPage {
  readonly items: readonly IssueComment[]
  readonly nextCursor: string | null
  readonly totalCount: number
}

export interface IssueViewerPermissions {
  readonly canEdit: boolean
  readonly canComment: boolean
  readonly canEditState: boolean
  readonly canEditLabels: boolean
  readonly canEditAssignees: boolean
  readonly canCreate: boolean
}

export interface IssuePage {
  readonly items: readonly IssueSummary[]
  readonly nextCursor: string | null
}

export type IssueTemplateFormField =
  | { readonly kind: 'markdown'; readonly id?: string; readonly value: string }
  | {
      readonly kind: 'input'
      readonly id: string
      readonly label: string
      readonly description?: string
      readonly placeholder?: string
      readonly value?: string
      readonly required: boolean
    }
  | {
      readonly kind: 'textarea'
      readonly id: string
      readonly label: string
      readonly description?: string
      readonly placeholder?: string
      readonly value?: string
      readonly render?: string
      readonly required: boolean
    }
  | {
      readonly kind: 'dropdown'
      readonly id: string
      readonly label: string
      readonly description?: string
      readonly options: readonly string[]
      readonly defaultIndex?: number
      readonly multiple: boolean
      readonly required: boolean
    }
  | {
      readonly kind: 'checkboxes'
      readonly id: string
      readonly label: string
      readonly description?: string
      readonly options: readonly { readonly label: string; readonly required: boolean }[]
    }

export interface IssueTemplate {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly title: string
  readonly body: string
  readonly labels: readonly string[]
  readonly assignees: readonly string[]
  readonly kind: 'markdown' | 'form'
  readonly fields: readonly IssueTemplateFormField[]
}

export interface IssueContactLink {
  readonly name: string
  readonly url: string
  readonly about: string
}

export interface IssueTemplatesResult {
  readonly templates: readonly IssueTemplate[]
  readonly blankIssuesEnabled: boolean
  readonly contactLinks: readonly IssueContactLink[]
}

export type IssueFailureCode = ChangeRequestFailureCode
export type IssueFailure = ChangeRequestFailure
export type IssueOutcome<T> = ChangeRequestOutcome<T>
