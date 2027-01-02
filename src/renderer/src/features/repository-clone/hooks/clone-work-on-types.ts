import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { SessionId } from '@shared/types/brand'
import type { RepositoryCloneErrorCode } from '@shared/types/repository-clone'

/*
 * What the "Clone and work on this" dialog works on: a pull request or merge request (whose
 * clone and Session the Host runs in one call) or an issue (a clone, then the issue's own Work on
 * this). Both answer in the same shape, so the dialog treats them alike.
 */

export interface CloneWorkOnSubject {
  readonly kind: 'change-request' | 'issue'
  readonly repository: SourceControlRepositoryIdentity
  /** The request's or the issue's web address. */
  readonly url: string
}

/** A started Session: what both Work on this answers hold, whatever else the request adds. */
export interface StartedCloneSession {
  readonly sessionId: SessionId
  readonly projectPath: string
  readonly warning?: string
}

export type CloneWorkOnOutcome =
  | ({ readonly status: 'started' } & StartedCloneSession)
  | {
      readonly status: 'clone-failed'
      readonly code: RepositoryCloneErrorCode
      readonly message: string
    }
  | {
      readonly status: 'work-on-refused'
      readonly message: string
      /** The cloned or adopted folder, already added as a project before Work on this refused. */
      readonly projectPath: string
    }
