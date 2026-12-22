import type { SESSION_RESOURCE_CATALOG_STALE_MESSAGE } from '@shared/types/session-resource'
import { Data } from 'effect'

export class ValidationIssuesError extends Data.TaggedError('ValidationIssuesError')<{
  readonly operation: string
  readonly issues: readonly string[]
}> {}

export class DatabaseBootstrapError extends Data.TaggedError('DatabaseBootstrapError')<{
  readonly stage: string
  readonly message: string
  readonly cause?: unknown
}> {}

export class DatabaseQueryError extends Data.TaggedError('DatabaseQueryError')<{
  readonly operation: string
  readonly cause?: unknown
}> {}

export class SettingsStoreReadError extends Data.TaggedError('SettingsStoreReadError')<{
  readonly operation: 'read' | 'decode'
  readonly message: string
  readonly key?: string
  readonly cause?: unknown
}> {}

export class ProviderLookupError extends Data.TaggedError('ProviderLookupError')<{
  readonly modelId: string
}> {}

export class SessionProjectionRepositoryError extends Data.TaggedError(
  'SessionProjectionRepositoryError',
)<{
  readonly operation: string
  readonly cause?: unknown
}> {}

export class SessionTitleRepositoryError extends Data.TaggedError('SessionTitleRepositoryError')<{
  readonly operation: string
  readonly cause?: unknown
}> {}

/** A Title model request that could not produce a title; the Session keeps its current title. */
export class SessionTitleGenerationError extends Data.TaggedError('SessionTitleGenerationError')<{
  /** `off`: the Title model was turned Off while the request waited for its turn. */
  readonly reason: 'no-model' | 'request-failed' | 'empty-response' | 'off'
  readonly message: string
  readonly cause?: unknown
}> {}

export class SessionResourceRepositoryError extends Data.TaggedError(
  'SessionResourceRepositoryError',
)<{
  readonly operation: string
  readonly cause?: unknown
}> {}

export class SessionResourceCatalogCursorError extends Data.TaggedError(
  'SessionResourceCatalogCursorError',
)<{
  readonly message: typeof SESSION_RESOURCE_CATALOG_STALE_MESSAGE
}> {}

export class SessionOutputRetryRepositoryError extends Data.TaggedError(
  'SessionOutputRetryRepositoryError',
)<{
  readonly operation: string
  readonly cause?: unknown
}> {}

export class SessionResourceStoreError extends Data.TaggedError('SessionResourceStoreError')<{
  readonly operation: string
  readonly cause?: unknown
}> {}

export class SessionResourceImageFetchError extends Data.TaggedError(
  'SessionResourceImageFetchError',
)<{
  readonly url: string
  readonly cause?: unknown
}> {}

export class SessionResourceThumbnailError extends Data.TaggedError(
  'SessionResourceThumbnailError',
)<{
  readonly operation: string
  readonly cause?: unknown
}> {}

export class SessionControlRepositoryError extends Data.TaggedError(
  'SessionControlRepositoryError',
)<{
  readonly operation: string
  readonly cause?: unknown
}> {}

export class ScheduledTaskRepositoryError extends Data.TaggedError('ScheduledTaskRepositoryError')<{
  readonly operation: string
  readonly cause?: unknown
}> {}

export class SessionControlOperationPendingError extends Data.TaggedError(
  'SessionControlOperationPendingError',
)<{
  readonly operation: string
  readonly sessionId: string
  readonly idempotencyKey: string
}> {}

export class SessionLifecycleRepositoryError extends Data.TaggedError(
  'SessionLifecycleRepositoryError',
)<{
  readonly operation: string
  readonly cause?: unknown
}> {}

export class SessionLifecyclePreparationError extends Data.TaggedError(
  'SessionLifecyclePreparationError',
)<{
  readonly operation: string
  readonly cause?: unknown
  /**
   * For a refusal a client can act on: its code, which a command error frame carries, and the
   * sentence that says why, shown as it is.
   */
  readonly code?: string
  readonly message?: string
}> {}

/**
 * A `message` or `start` named a model the Session may not switch to: the project's catalog does
 * not list it, or its provider restrictions refuse the model's provider (ADR 0071). The Session
 * keeps its model.
 */
export class SessionModelChangeRefusedError extends Data.TaggedError(
  'SessionModelChangeRefusedError',
)<{
  readonly code: 'model_not_found' | 'model_provider_restricted'
  readonly message: string
}> {}

export class LocalSessionProfileRepositoryError extends Data.TaggedError(
  'LocalSessionProfileRepositoryError',
)<{
  readonly operation: string
  readonly cause?: unknown
}> {}

export class LocalSessionAuthenticationError extends Data.TaggedError(
  'LocalSessionAuthenticationError',
)<{
  readonly code: 'profile_not_found' | 'profile_revoked' | 'credential_rejected'
}> {}

export class LocalSessionCommandAuthorizationError extends Data.TaggedError(
  'LocalSessionCommandAuthorizationError',
)<{
  readonly code:
    | 'capability_denied'
    | 'target_scope_denied'
    | 'authorization_ceiling_exceeded'
    | 'profile_not_found'
    | 'profile_revoked'
  readonly missing?: readonly string[]
  /** Why this particular refusal happened, when the code's general reason would mislead. */
  readonly detail?: string
}> {}

export class SessionAuthorizationTargetRepositoryError extends Data.TaggedError(
  'SessionAuthorizationTargetRepositoryError',
)<{
  readonly operation: string
  readonly cause?: unknown
}> {}

export class SessionHostRecoveryRepositoryError extends Data.TaggedError(
  'SessionHostRecoveryRepositoryError',
)<{
  readonly operation: string
  readonly cause?: unknown
}> {}

export class SessionQueryRepositoryError extends Data.TaggedError('SessionQueryRepositoryError')<{
  readonly operation: string
  readonly cause?: unknown
}> {}

export class SessionExportOperationRepositoryError extends Data.TaggedError(
  'SessionExportOperationRepositoryError',
)<{
  readonly operation: string
  readonly cause?: unknown
}> {}

export class SessionExportArtifactError extends Data.TaggedError('SessionExportArtifactError')<{
  readonly operation: string
  readonly message: string
  readonly cause?: unknown
}> {}

export class ExtensionDiscoveryError extends Data.TaggedError('ExtensionDiscoveryError')<{
  readonly operation: string
  readonly cause?: unknown
}> {}

export class ExtensionLifecycleRepositoryError extends Data.TaggedError(
  'ExtensionLifecycleRepositoryError',
)<{
  readonly operation: string
  readonly cause?: unknown
}> {}

export class ExtensionProjectOverrideRepositoryError extends Data.TaggedError(
  'ExtensionProjectOverrideRepositoryError',
)<{
  readonly operation: string
  readonly cause?: unknown
}> {}

export class ExtensionStorageRepositoryError extends Data.TaggedError(
  'ExtensionStorageRepositoryError',
)<{
  readonly operation: string
  readonly cause?: unknown
}> {}

/** A refusal or failure of an extension's `openwaggle.sqlite` call; `message` is what the extension reads. */
export class ExtensionSqliteHostError extends Data.TaggedError('ExtensionSqliteHostError')<{
  readonly operation: string
  readonly message: string
  readonly cause?: unknown
}> {}

export class ExtensionBuildRunnerError extends Data.TaggedError('ExtensionBuildRunnerError')<{
  readonly operation: string
  readonly cause?: unknown
}> {}

export class ExtensionPackageRepositoryError extends Data.TaggedError(
  'ExtensionPackageRepositoryError',
)<{
  readonly operation: string
  readonly cause?: unknown
}> {}

export class DocsBundleError extends Data.TaggedError('DocsBundleError')<{
  readonly operation: string
  readonly cause?: unknown
}> {}

export class WorkspaceFileError extends Data.TaggedError('WorkspaceFileError')<{
  readonly operation: string
  readonly message: string
  readonly cause?: unknown
}> {}
