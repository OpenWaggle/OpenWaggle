import type { SchemaType } from '@shared/schema'
import type {
  ISSUE_LIST_VIEWS,
  ISSUE_REACTION_CONTENTS,
  issueRepositoryReadTargetSchema,
  issueSectionRequestSchema,
  issueWriteSchema,
} from '@shared/schemas/issue-page'
import type { SessionId } from './brand'
import type { ChangeRequestImage } from './change-request-page'
import type {
  IssueCapabilities,
  IssueCommentsPage,
  IssueDetail,
  IssueLabel,
  IssueListFilters,
  IssueListState,
  IssueOutcome,
  IssueSummary,
  IssueTrackerId,
  IssueViewerPermissions,
} from './issue-tracker'

export type IssueListView = (typeof ISSUE_LIST_VIEWS)[number]
export type IssueReactionContent = (typeof ISSUE_REACTION_CONTENTS)[number]

export interface IssueListQuery {
  readonly view: IssueListView
  readonly state: IssueListState
  readonly host?: string
  readonly filters?: IssueListFilters
  readonly page?: {
    readonly host: string
    readonly tracker: IssueTrackerId
    readonly cursor: string
  }
  readonly limit?: number
}

export interface IssueProjectRepository {
  readonly projectPath: string
  readonly tracker: IssueTrackerId
  readonly host: string
  readonly repository: string
  readonly canCreate: boolean
}

export interface IssuePageRow extends IssueSummary {
  readonly projectPath: string | null
}

export interface IssueHostRows {
  readonly items: readonly IssuePageRow[]
  readonly nextCursor: string | null
}

export type IssueListCapabilities = Pick<
  IssueCapabilities,
  | 'listStates'
  | 'hostWideList'
  | 'hostListFilters'
  | 'labels'
  | 'assignees'
  | 'create'
  | 'templates'
>

export interface IssueHostList {
  readonly tracker: IssueTrackerId
  readonly host: string
  readonly scope: 'host' | 'projects'
  readonly capabilities: IssueListCapabilities | null
  readonly outcome: IssueOutcome<IssueHostRows>
}

export interface IssuePageList {
  readonly hosts: readonly IssueHostList[]
  readonly projects: readonly IssueProjectRepository[]
}

export interface IssuePageDetail {
  readonly detail: IssueDetail
  readonly permissions: IssueViewerPermissions | null
  readonly capabilities: IssueCapabilities
  readonly projectPath: string | null
}

export interface IssueAssigneeCandidate {
  readonly login: string
  readonly name: string | null
  readonly avatarUrl: string | null
}

export interface IssueAssigneeCandidates {
  readonly items: readonly IssueAssigneeCandidate[]
}

export interface IssueLabelCandidates {
  readonly items: readonly IssueLabel[]
}

export type IssueSectionRequest = SchemaType<typeof issueSectionRequestSchema>

export interface IssueSections {
  readonly detail: IssuePageDetail
  readonly comments: IssueCommentsPage
  readonly 'label-candidates': IssueLabelCandidates
  readonly 'assignee-candidates': IssueAssigneeCandidates
  readonly image: ChangeRequestImage
}

export type IssueSectionName = keyof IssueSections

export type IssueSectionRead = {
  readonly [K in IssueSectionName]: {
    readonly section: K
    readonly outcome: IssueOutcome<IssueSections[K]>
  }
}[IssueSectionName]

export type IssueRepositoryReadTarget = SchemaType<typeof issueRepositoryReadTargetSchema>

export type IssueWrite = SchemaType<typeof issueWriteSchema>

export type IssueWriteResult =
  | {
      readonly status: 'done'
      readonly detail?: IssueDetail | null
      readonly notice?: string
    }
  | {
      readonly status: 'refused' | 'cancelled' | 'failed'
      readonly message: string
      readonly code?: string
    }

export interface IssueCreateRequest {
  readonly target: IssueRepositoryReadTarget
  readonly title: string
  readonly body?: string
  readonly labels?: readonly string[]
  readonly assignees?: readonly string[]
  readonly linkToSessionId?: SessionId
}

export type IssueCreateResult =
  | {
      readonly status: 'done'
      readonly issue: IssueSummary
      readonly notice?: string
    }
  | {
      readonly status: 'refused' | 'failed'
      readonly message: string
      readonly code?: string
    }

export interface IssueLinkedSession {
  readonly sessionId: SessionId
  readonly title: string
  readonly projectPath: string | null
  readonly archived: boolean
}

export interface IssueLinkedSessions {
  readonly byKey: Readonly<Record<string, readonly IssueLinkedSession[]>>
}

/** Sessionless, desktop-only Host event published when an issue is read with changes, written, or created. */
export interface IssuesChangedEvent {
  readonly kind: 'issues-changed'
  readonly key: string
  readonly url: string
  readonly change: 'read' | 'write' | 'create'
}
