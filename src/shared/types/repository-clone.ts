import type { SessionId } from './brand'
import type { SourceControlProviderId, SourceControlRepositoryIdentity } from './change-request'
import type { WorkOnChangeRequestRefusal } from './change-request-work-on'

/*
 * Cloning a repository from OpenWaggle (issue #702 stories 67 and 69): inspect a destination
 * folder or pasted Git URL, list repositories from connected source-control hosts, clone in the
 * foreground ("Work on this") or in the background with live progress, cancellation, retry,
 * dismissal, and project registration.
 */

/** Progress message published once `git clone` finishes and OpenWaggle transitions into Work on this. */
export const CLONE_OPENING_SESSION_MESSAGE = 'Adding project and opening Session…'

/** What a retry of a clone the Host no longer holds answers; the window then drops its banner. */
export const CLONE_NO_LONGER_TRACKED_MESSAGE = 'This clone is no longer tracked.'

export type RepositoryCloneProgressPhase =
  | 'starting'
  | 'counting'
  | 'compressing'
  | 'receiving'
  | 'resolving'
  | 'checking-out'
  | 'done'
  | 'failed'
  | 'cancelled'

export type RepositoryCloneErrorCode =
  | 'signed-out'
  | 'no-access'
  | 'folder-exists'
  | 'network'
  | 'cancelled'
  | 'invalid-destination'
  | 'unknown'

/** Live state of one Host-tracked background repository clone (#702 story 67). */
export interface BackgroundRepositoryCloneSnapshot {
  readonly cloneId: string
  readonly displayName: string
  readonly remoteUrl: string
  readonly destinationPath: string
  readonly parentDirectory: string
  readonly folderName: string
  /** Set when cloned from a decided provider host; null for plain-git URL clones. */
  readonly repository: SourceControlRepositoryIdentity | null
  readonly phase: RepositoryCloneProgressPhase
  readonly percent: number | null
  readonly message: string
  /** True when Git has emitted no progress output for a while. */
  readonly stalled: boolean
  readonly error: string | null
  readonly errorCode: RepositoryCloneErrorCode | null
  /** Canonical registered project path once the clone completed. */
  readonly projectPath: string | null
  readonly startedAt: number
  readonly endedAt: number | null
  readonly sequence: number
}

export interface RepositoryCloneProgress {
  readonly operationId: string
  readonly phase: RepositoryCloneProgressPhase
  readonly percent: number | null
  readonly message: string
  /** Present when this progress update belongs to a Host-tracked background clone. */
  readonly snapshot?: BackgroundRepositoryCloneSnapshot
}

export type InspectCloneDestinationResult =
  | { readonly status: 'ready'; readonly fullPath: string }
  | { readonly status: 'existing-clone'; readonly fullPath: string }
  | { readonly status: 'occupied'; readonly fullPath: string; readonly reason: string }
  | { readonly status: 'invalid'; readonly fullPath: string | null; readonly reason: string }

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

export interface CloneHostSummary {
  readonly provider: SourceControlProviderId
  readonly host: string
}

export interface ListCloneHostsResult {
  readonly hosts: readonly CloneHostSummary[]
}

export interface CloneHostRepositoryItem {
  readonly provider: SourceControlProviderId
  readonly host: string
  readonly owner: string
  readonly repository: string
  readonly fullName: string
  readonly description: string | null
  readonly isPrivate: boolean
  readonly defaultBranch: string | null
  readonly updatedAt: string | null
  readonly cloneUrl: string
  /** Non-null when an OpenWaggle project already has a remote pointing to this repository (#811). */
  readonly existingProjectPath: string | null
}

export type ListCloneHostRepositoriesResult =
  | { readonly ok: true; readonly repositories: readonly CloneHostRepositoryItem[] }
  | { readonly ok: false; readonly code: string; readonly message: string }

export type InspectCloneUrlResult =
  | {
      readonly ok: true
      readonly normalizedUrl: string
      readonly transport: 'https' | 'ssh'
      readonly host: string
      readonly owner: string | null
      readonly repositoryName: string
      readonly displayName: string
      /** Non-null when the HTTPS URL matches a decided connected provider host. */
      readonly repository: SourceControlRepositoryIdentity | null
      /** Non-null when an OpenWaggle project already has a remote matching this repository (#811). */
      readonly existingProjectPath: string | null
      readonly destination?: InspectCloneDestinationResult
    }
  | { readonly ok: false; readonly reason: string }

export type BackgroundCloneTarget =
  | { readonly kind: 'host'; readonly repository: SourceControlRepositoryIdentity }
  | { readonly kind: 'url'; readonly url: string }

export type StartBackgroundCloneResult =
  | {
      readonly ok: true
      readonly snapshot: BackgroundRepositoryCloneSnapshot
      /** True when an existing clone at destination was adopted immediately without cloning again. */
      readonly adopted?: boolean
    }
  | {
      readonly ok: false
      readonly code: RepositoryCloneErrorCode
      readonly message: string
    }

export interface ListActiveBackgroundClonesResult {
  readonly clones: readonly BackgroundRepositoryCloneSnapshot[]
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
  | { readonly action: 'list-hosts' }
  | {
      readonly action: 'list-repositories'
      readonly provider: SourceControlProviderId
      readonly host: string
      readonly query?: string
      readonly limit?: number
    }
  | {
      readonly action: 'inspect-url'
      readonly url: string
      readonly parentDirectory?: string
      readonly folderName?: string
    }
  | {
      readonly action: 'start-clone'
      readonly cloneId?: string
      readonly target: BackgroundCloneTarget
      readonly parentDirectory: string
      readonly folderName: string
    }
  | { readonly action: 'list-active' }
  | { readonly action: 'retry'; readonly cloneId: string }
  | { readonly action: 'dismiss'; readonly cloneId: string }

export type RepositoryCloneOperationResult =
  | InspectCloneDestinationResult
  | RepositoryCloneResult
  | CloneAndWorkOnResult
  | { readonly cancelled: boolean }
  | ListCloneHostsResult
  | ListCloneHostRepositoriesResult
  | InspectCloneUrlResult
  | StartBackgroundCloneResult
  | ListActiveBackgroundClonesResult
  | { readonly dismissed: boolean }
