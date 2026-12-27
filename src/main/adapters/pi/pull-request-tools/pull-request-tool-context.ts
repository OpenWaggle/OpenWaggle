import type { ExtensionContext } from '@earendil-works/pi-coding-agent'
import type { AgentAuthorizationMode } from '@shared/types/agent-authorization'
import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { SourceControlProviderSource } from '@shared/types/source-control'
import type {
  ChangeRequestFailure,
  ChangeRequestOutcome,
  ChangeRequestTarget,
} from '@shared/types/change-request-driver'
import type { ChangeRequestService } from '../../../services/source-control/change-request-service'
import type {
  AgentChangeRequestWatches,
  linkAgentCreatedChangeRequest,
} from '../../../services/source-control/found-change-request-listener'
import type { SourceControlToolBackend } from '../source-control-tool-backend'
import type { PullRequestToolName } from './pull-request-tools-parameters'

/*
 * What the main bundle hands the pull request tools' module on each call (types only, so neither
 * side bundles the other): the Session, its Workspace, the source-control services and how to ask.
 */

/** A URL's repository, and how its host's provider was decided. */
export interface PullRequestRemoteRepository {
  readonly repository: SourceControlRepositoryIdentity
  readonly source: SourceControlProviderSource | null
}

/** The source-control services the tools read and change, injectable for tests. */
export interface PullRequestToolBackend extends Pick<
  SourceControlToolBackend,
  'access' | 'openWorkingTree' | 'resolveProjectRoot' | 'currentBranch' | 'findCurrentChangeRequest'
> {
  /** The Host's change-request service (`changeRequestService()`). */
  readonly service: () => {
    readonly use: <T>(
      run: (service: ChangeRequestService) => Promise<ChangeRequestOutcome<T>>,
    ) => Promise<ChangeRequestOutcome<T>>
  }
  /** A repository URL's identity, decided the way the Session's own remote is (ADR 0048). */
  readonly resolveRemoteRepository: (
    workingPath: string,
    remoteUrl: string,
  ) => Promise<PullRequestRemoteRepository | null>
  readonly linkCreated: typeof linkAgentCreatedChangeRequest
  /** The Session Host's Change request watches, or null in a process that runs none. */
  readonly watches: () => AgentChangeRequestWatches | null
  /** Saves a result too large for the model whole and answers its path. */
  readonly saveFullResult: (
    text: string,
    scratchDirectory: string | undefined,
    toolCallId: string,
  ) => Promise<string | undefined>
}

export interface PullRequestToolWorkspace {
  readonly workingPath: string
  readonly projectPath: string
}

/** One call of one tool. */
export interface PullRequestToolCall {
  readonly name: PullRequestToolName
  readonly toolCallId: string
  readonly params: unknown
  readonly ctx: ExtensionContext
  readonly signal?: AbortSignal
  readonly sessionId: string
  readonly workspace: () => Promise<PullRequestToolWorkspace | null>
  readonly backend: PullRequestToolBackend
  /** The Session's access mode now; asked only when the Run has no approver. */
  readonly resolveAuthorizationMode?: () => Promise<AgentAuthorizationMode>
  readonly scratchDirectory?: string
}

/** What the tool gives the model. */
export interface PullRequestToolOutput {
  readonly text: string
  readonly details: unknown
  readonly isError: boolean
}

/**
 * What a tool's handler answers: a JSON value, or a failure. `toolOutput` redacts and cuts the
 * failure's message and every host text member of the value.
 */
export type PullRequestToolAnswer =
  | { readonly ok: true; readonly value: object }
  | ChangeRequestFailure

/** A handler's view of the call. */
export interface PullRequestToolEnv {
  readonly call: PullRequestToolCall
  readonly workingPath: string
  readonly projectRoot: string
  /** One call of the change-request service. */
  readonly service: <T>(
    run: (service: ChangeRequestService) => Promise<ChangeRequestOutcome<T>>,
  ) => Promise<ChangeRequestOutcome<T>>
}

/** A request the call named, resolved. */
export interface ResolvedPullRequest {
  readonly target: ChangeRequestTarget
  /** `owner/name#number` (`!number` on GitLab), for messages and grant keys. */
  readonly label: string
}
