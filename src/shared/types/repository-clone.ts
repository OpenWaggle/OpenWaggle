import type { SessionId } from './brand'
import type { SourceControlRepositoryIdentity } from './change-request'
import type { WorkOnChangeRequestRefusal } from './change-request-work-on'

/*
 * Cloning a repository from OpenWaggle (issue #702 story 69, reusable by story 67): inspect a
 * destination folder, clone with live progress and cancellation, add the folder as a project, and
 * optionally continue straight into "Work on this".
 */

/** Progress message published once `git clone` finishes and OpenWaggle transitions into Work on this. */
export const CLONE_OPENING_SESSION_MESSAGE = 'Adding project and opening Session…'

export type RepositoryCloneProgressPhase =
  | 'starting'
  | 'counting'
  | 'compressing'
  | 'receiving'
  | 'resolving'
  | 'checking-out'

export interface RepositoryCloneProgress {
  readonly operationId: string
  readonly phase: RepositoryCloneProgressPhase
  readonly percent: number | null
  readonly message: string
}

export type InspectCloneDestinationResult =
  | { readonly status: 'ready'; readonly fullPath: string }
  | { readonly status: 'existing-clone'; readonly fullPath: string }
  | { readonly status: 'occupied'; readonly fullPath: string; readonly reason: string }
  | { readonly status: 'invalid'; readonly fullPath: string | null; readonly reason: string }

export type RepositoryCloneErrorCode =
  | 'signed-out'
  | 'no-access'
  | 'folder-exists'
  | 'network'
  | 'cancelled'
  | 'invalid-destination'
  | 'unknown'

export type RepositoryCloneResult =
  | {
      readonly ok: true
      readonly projectPath: string
      /** False when an existing clone at that path was added as a project without cloning again. */
      readonly cloned: boolean
    }
  | {
      readonly ok: false
      readonly code: RepositoryCloneErrorCode
      readonly message: string
    }

export type CloneAndWorkOnResult =
  | {
      readonly status: 'started'
      readonly sessionId: SessionId
      readonly projectPath: string
      readonly branch: string
      readonly pushesToRequest: boolean
      readonly warning?: string
    }
  | {
      readonly status: 'clone-failed'
      readonly code: RepositoryCloneErrorCode
      readonly message: string
    }
  | {
      readonly status: 'work-on-refused'
      readonly reason: WorkOnChangeRequestRefusal
      readonly message: string
      /** The cloned or adopted folder, already added as a project before Work on this refused. */
      readonly projectPath: string
    }

export interface RepositoryCloneDestinationInput {
  readonly parentDirectory: string
  readonly folderName: string
  readonly repository: SourceControlRepositoryIdentity
}

export type RepositoryCloneOperation =
  | ({ readonly action: 'inspect' } & RepositoryCloneDestinationInput)
  | ({ readonly action: 'clone'; readonly operationId: string } & RepositoryCloneDestinationInput)
  | ({
      readonly action: 'clone-and-work-on'
      readonly operationId: string
      readonly url: string
    } & RepositoryCloneDestinationInput)
  | { readonly action: 'cancel'; readonly operationId: string }

export type RepositoryCloneOperationResult =
  | InspectCloneDestinationResult
  | RepositoryCloneResult
  | CloneAndWorkOnResult
  | { readonly cancelled: boolean }
