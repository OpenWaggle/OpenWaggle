import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import type {
  ExtensionContributionRegistryView,
  ExtensionLifecycleMutationTarget,
  ExtensionManagerView,
  ExtensionPackageSummary,
} from '@shared/types/extensions'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { createRendererLogger } from '@/shared/lib/logger'

const logger = createRendererLogger('extensions-settings')

export interface ExtensionsSectionController {
  readonly view: ExtensionManagerView | null
  readonly contributionRegistry: ExtensionContributionRegistryView | null
  readonly loading: boolean
  readonly updatingExtensionId: string | null
  readonly error: string | null
  readonly refresh: () => Promise<void>
  readonly setEnabled: (
    extensionPackage: ExtensionPackageSummary,
    enabled: boolean,
  ) => Promise<void>
  readonly setProjectDisabled: (
    extensionPackage: ExtensionPackageSummary,
    projectPath: string,
    disabled: boolean,
  ) => Promise<void>
  readonly remove: (extensionPackage: ExtensionPackageSummary) => Promise<void>
}

interface MutationSnapshot {
  readonly pending: boolean
  readonly error: Error | null
  readonly extensionId: string | null
}

type MutationSlot = 'enabled' | 'projectDisabled' | 'remove'
export type MutationSnapshots = Readonly<Record<MutationSlot, MutationSnapshot>>

/** The Session Host's reason, without the transport text Electron puts in front of it. */
export function describeExtensionControllerError(error: unknown) {
  return ipcFailureMessage(error, 'Failed to load extensions.')
}

export function mutationSnapshot(input: {
  readonly error: Error | null
  readonly isPending: boolean
  readonly variables: ExtensionLifecycleMutationTarget | undefined
}) {
  return {
    error: input.error,
    pending: input.isPending,
    extensionId: input.variables?.extensionId ?? null,
  }
}

export function extensionMutationState(mutations: MutationSnapshots) {
  return {
    latestError: mutationError({
      enabledError: mutations.enabled.error,
      projectDisabledError: mutations.projectDisabled.error,
      removeError: mutations.remove.error,
    }),
    pending: hasPendingMutation({
      enabledPending: mutations.enabled.pending,
      projectDisabledPending: mutations.projectDisabled.pending,
      removePending: mutations.remove.pending,
    }),
    updatingId: getUpdatingExtensionId({
      enabledPending: mutations.enabled.pending,
      enabledExtensionId: mutations.enabled.extensionId,
      projectDisabledPending: mutations.projectDisabled.pending,
      projectDisabledExtensionId: mutations.projectDisabled.extensionId,
      removePending: mutations.remove.pending,
      removeExtensionId: mutations.remove.extensionId,
    }),
  }
}

export function extensionControllerError(input: {
  readonly extensionsError: Error | null
  readonly contributionsError: Error | null
  readonly mutationLatestError: Error | null
}) {
  return (
    controllerError({
      queryError: input.extensionsError,
      latestMutationError: input.mutationLatestError,
    }) ??
    (input.contributionsError ? describeExtensionControllerError(input.contributionsError) : null)
  )
}

export function getUpdatingExtensionId({
  enabledPending,
  enabledExtensionId,
  projectDisabledPending,
  projectDisabledExtensionId,
  removePending,
  removeExtensionId,
}: {
  readonly enabledPending: boolean
  readonly enabledExtensionId: string | null
  readonly projectDisabledPending: boolean
  readonly projectDisabledExtensionId: string | null
  readonly removePending: boolean
  readonly removeExtensionId: string | null
}) {
  if (enabledPending) {
    return enabledExtensionId
  }
  if (projectDisabledPending) {
    return projectDisabledExtensionId
  }
  if (removePending) {
    return removeExtensionId
  }
  return null
}

export function hasPendingMutation({
  enabledPending,
  projectDisabledPending,
  removePending,
}: {
  readonly enabledPending: boolean
  readonly projectDisabledPending: boolean
  readonly removePending: boolean
}) {
  return enabledPending || projectDisabledPending || removePending
}

export function mutationError({
  enabledError,
  projectDisabledError,
  removeError,
}: {
  readonly enabledError: Error | null
  readonly projectDisabledError: Error | null
  readonly removeError: Error | null
}) {
  return enabledError ?? projectDisabledError ?? removeError
}

export function controllerError({
  queryError,
  latestMutationError,
}: {
  readonly queryError: Error | null
  readonly latestMutationError: Error | null
}) {
  if (queryError) {
    return describeExtensionControllerError(queryError)
  }
  return latestMutationError ? describeExtensionControllerError(latestMutationError) : null
}

export function packageScopeToMutationScope(extensionPackage: ExtensionPackageSummary) {
  if (extensionPackage.scope.kind === OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND) {
    return { kind: OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND }
  }

  if (!extensionPackage.scope.projectPath) {
    throw new Error('Project extension scope is missing a project path.')
  }

  return {
    kind: OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND,
    projectPath: extensionPackage.scope.projectPath,
  }
}

export function logMutationFailure({
  action,
  extensionPackage,
  projectPath,
  viewProjectPaths,
  error,
}: {
  readonly action: string
  readonly extensionPackage: ExtensionPackageSummary
  readonly projectPath: string | null
  readonly viewProjectPaths: readonly string[]
  readonly error: unknown
}) {
  logger.warn('Extension mutation failed', {
    action,
    extensionId: extensionPackage.id,
    scopeKind: extensionPackage.scope.kind,
    projectPath: projectPath ?? 'none',
    viewProjectPaths,
    error: describeExtensionControllerError(error),
  })
}
