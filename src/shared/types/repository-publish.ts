import type { SourceControlProviderId, SourceControlRepositoryIdentity } from './change-request'

/** Visibility of a repository published from OpenWaggle (#702 story 68). */
export const REPOSITORY_PUBLISH_VISIBILITIES = ['private', 'public'] as const
export type RepositoryPublishVisibility = (typeof REPOSITORY_PUBLISH_VISIBILITIES)[number]

/** What a host reports after creating a repository: GitLab also has `internal`, visible to its signed-in users. */
export type RepositoryVisibility = RepositoryPublishVisibility | 'internal'

/** Owner kinds each provider has: a group is a GitLab namespace, an organization exists on GitHub and Source. */
export const REPOSITORY_OWNER_KINDS_BY_PROVIDER: Readonly<
  Record<SourceControlProviderId, readonly RepositoryOwnerKind[]>
> = {
  github: ['personal', 'organization'],
  gitlab: ['personal', 'group'],
  'tanstack-source': ['personal', 'organization'],
}

/** Kind of owner account or namespace where a host can create a repository. */
export const REPOSITORY_OWNER_KINDS = ['personal', 'organization', 'group'] as const
export type RepositoryOwnerKind = (typeof REPOSITORY_OWNER_KINDS)[number]

/** An owner (personal account, organization, or group) available to create a repository under. */
export interface RepositoryOwner {
  /** Account login (GitHub / TanStack Source) or namespace full path (GitLab). */
  readonly login: string
  /** Human-readable label shown in the owner picker. */
  readonly label: string
  readonly kind: RepositoryOwnerKind
  /** Numeric namespace ID used by GitLab when creating under a group. */
  readonly namespaceId?: number
}

/** Input passed to a provider driver to create a new empty repository. */
export interface CreateRepositoryInput {
  readonly owner: string
  readonly ownerKind: RepositoryOwnerKind
  readonly namespaceId?: number
  readonly name: string
  readonly visibility: RepositoryPublishVisibility
  readonly description?: string
}

/** Repository returned by a provider driver after creating it on the host. */
export interface CreatedRepository {
  readonly repository: SourceControlRepositoryIdentity
  /** Null when the host created the repository but answered with a URL OpenWaggle cannot use. */
  readonly cloneUrl: string | null
  readonly webUrl: string | null
  readonly visibility: RepositoryVisibility
}

/** One connected host that supports creating repositories and has no remote in this project yet. */
export interface RepositoryPublishHostOption {
  readonly provider: SourceControlProviderId
  /** Display name of the provider (for example `GitHub`), so the renderer needs no provider table. */
  readonly providerLabel: string
  readonly host: string
  /** Remote name OpenWaggle will add for this host (for example `origin`, `github`, or `gitlab`). */
  readonly remoteName: string
  /** Owners loaded for this host; empty when `includeOwners` was false or owner loading failed. */
  readonly owners: readonly RepositoryOwner[]
  /** Present when loading owners for this host failed while inspecting. */
  readonly ownersError?: string
}

export type RepositoryPublishUnavailableReason =
  | 'not-git-repo'
  | 'detached-head'
  | 'no-commits'
  | 'no-connected-hosts'
  | 'all-hosts-have-remotes'

/** Result of inspecting a local project for publishing to a connected host. */
export type RepositoryPublishInspectResult =
  | {
      readonly status: 'ready'
      readonly projectPath: string
      readonly branch: string
      readonly suggestedName: string
      readonly hosts: readonly RepositoryPublishHostOption[]
    }
  | {
      readonly status: 'unavailable'
      readonly reason: RepositoryPublishUnavailableReason
      readonly message: string
      readonly projectPath: string
    }

/** Parameters the person chose in the Publish repository dialog. */
export interface RepositoryPublishRequest {
  readonly projectPath: string
  readonly provider: SourceControlProviderId
  readonly host: string
  readonly owner: string
  readonly ownerKind: RepositoryOwnerKind
  readonly namespaceId?: number
  readonly name: string
  readonly visibility: RepositoryPublishVisibility
  readonly description?: string
}

export type RepositoryPublishFailureCode =
  | 'invalid-input'
  | 'not-git-repo'
  | 'detached-head'
  | 'no-commits'
  | 'host-not-configured'
  | 'remote-exists'
  | 'unsupported'
  | 'not-authenticated'
  | 'forbidden'
  | 'already-exists'
  | 'rate-limited'
  | 'rejected'
  /** The remote, branch, owner or upstream differs from what the confirmation showed. */
  | 'changed'
  | 'unknown'

/** Text shown in the main-process native confirmation dialog before creating and pushing. */
export interface RepositoryPublishConfirmation {
  readonly title: string
  readonly message: string
  readonly detail: string
  readonly confirmLabel: string
}

/**
 * What the confirmation showed and the person agreed to. `confirm` sends it back and the Host
 * refuses when it would now do something else (a remote named `origin` added meanwhile).
 */
export interface RepositoryPublishExpected {
  readonly remoteName: string
  readonly branch: string
  /** The resolved owner login the repository is created under. */
  readonly owner: string
  /** The branch's upstream as `remote/branch` that the push leaves alone, or null when it has none. */
  readonly upstream: string | null
}

/** Host answer to `prepare`: either a confirmation prompt to show the person or a refusal. */
export type RepositoryPublishPrepareResult =
  | {
      readonly status: 'confirm'
      readonly confirmation: RepositoryPublishConfirmation
      readonly expected: RepositoryPublishExpected
    }
  | {
      readonly status: 'refused'
      readonly code: RepositoryPublishFailureCode
      readonly message: string
    }

/** Final outcome of publishing a local repository after confirmation. */
export type RepositoryPublishResult =
  | {
      readonly status: 'published'
      readonly repository: SourceControlRepositoryIdentity
      /** Null when the host answered with a web URL OpenWaggle cannot use. */
      readonly webUrl: string | null
      readonly cloneUrl: string
      readonly remoteName: string
      readonly branch: string
      readonly visibility: RepositoryVisibility
    }
  | {
      readonly status: 'partial-failure'
      readonly repository: SourceControlRepositoryIdentity
      readonly webUrl: string | null
      readonly cloneUrl: string | null
      readonly remoteAdded: boolean
      readonly remoteName: string
      readonly branch: string
      readonly stage: 'remote-add' | 'push'
      readonly message: string
    }
  | {
      readonly status: 'cancelled'
      readonly message: string
    }
  | {
      readonly status: 'failed'
      readonly code: RepositoryPublishFailureCode
      readonly message: string
    }

/** Operations the Session Host accepts on `source-control:repository-publish` (revision 46). */
export type RepositoryPublishHostOperation =
  | {
      readonly action: 'inspect'
      readonly projectPath: string
      /** False skips owner API calls for fast offline availability checks; defaults to true. */
      readonly includeOwners?: boolean
    }
  | {
      readonly action: 'prepare'
      readonly request: RepositoryPublishRequest
    }
  | {
      readonly action: 'confirm'
      readonly request: RepositoryPublishRequest
      readonly expected: RepositoryPublishExpected
    }

export type RepositoryPublishHostOperationResult =
  | RepositoryPublishInspectResult
  | RepositoryPublishPrepareResult
  | RepositoryPublishResult

/**
 * Operations the renderer sends on `source-control:publish-repository`.
 * The main process intercepts `publish` to run Host `prepare`, show the native confirmation
 * dialog, and only then invoke Host `confirm`. The renderer can never invoke `confirm` directly.
 */
export type RepositoryPublishWindowOperation =
  | {
      readonly action: 'inspect'
      readonly projectPath: string
      readonly includeOwners?: boolean
    }
  | {
      readonly action: 'publish'
      readonly request: RepositoryPublishRequest
    }

export type RepositoryPublishWindowOperationResult =
  | RepositoryPublishInspectResult
  | RepositoryPublishResult
