import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import type {
  ExtensionLifecycleMutationTarget,
  ExtensionSetEnabledInput,
  ExtensionSetProjectDisabledInput,
} from '@shared/types/extensions'
import { defaultExtensionLifecycleState } from '../extensions/lifecycle-defaults'
import type {
  DiscoveredExtensionPackage,
  ExtensionLifecycleKey,
  ExtensionLifecycleState,
  ExtensionPackageScope,
  ExtensionProjectOverrideKey,
} from '../extensions/types'

function scopeKey(scope: ExtensionPackageScope) {
  return scope.kind === OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND
    ? `${OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND}:${OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_ID}`
    : `${OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND}:${scope.projectPath}`
}

function scopeMatches(left: ExtensionPackageScope, right: ExtensionPackageScope) {
  return scopeKey(left) === scopeKey(right)
}

export function getViewProjectPaths(input: ExtensionSetEnabledInput) {
  if (input.viewProjectPaths !== undefined && input.viewProjectPaths.length > 0) {
    return input.viewProjectPaths
  }

  return input.scope.kind === OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND
    ? [input.scope.projectPath]
    : []
}

export function getProjectDisabledViewProjectPaths(input: ExtensionSetProjectDisabledInput) {
  if (input.viewProjectPaths !== undefined && input.viewProjectPaths.length > 0) {
    return input.viewProjectPaths
  }

  return [input.projectPath]
}

export function getLifecycleDiscoveryProjectPath(input: ExtensionSetEnabledInput) {
  return input.scope.kind === OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND
    ? input.scope.projectPath
    : null
}

export function lifecycleKey(input: ExtensionSetEnabledInput) {
  return {
    extensionId: input.extensionId,
    scope: input.scope,
  } satisfies ExtensionLifecycleKey
}

export function projectOverrideKey(input: ExtensionSetProjectDisabledInput) {
  return {
    extensionId: input.extensionId,
    scope: input.scope,
    projectPath: input.projectPath,
  } satisfies ExtensionProjectOverrideKey
}

export function findPackage(
  packages: readonly DiscoveredExtensionPackage[],
  input: Pick<ExtensionLifecycleMutationTarget, 'extensionId' | 'scope'>,
) {
  return (
    packages.find(
      (extensionPackage) =>
        extensionPackage.id === input.extensionId &&
        scopeMatches(extensionPackage.scope, input.scope),
    ) ?? null
  )
}

const RETRIED_FAILURE_CODES: ReadonlySet<string> = new Set([
  OPENWAGGLE_EXTENSION.DIAGNOSTIC.CODE.BUILD_FAILED,
  OPENWAGGLE_EXTENSION.DIAGNOSTIC.CODE.BUILD_ARTIFACTS_INVALID,
  OPENWAGGLE_EXTENSION.DIAGNOSTIC.CODE.RUNTIME_LOAD_FAILED,
])

function withoutRetriedFailures(state: ExtensionLifecycleState) {
  return state.diagnostics.filter((diagnostic) => !RETRIED_FAILURE_CODES.has(diagnostic.code))
}

/**
 * The state after the person turns an extension on or off. Turning it on is also how they try
 * again after a failure: it forgets a failed build and a failed runtime load, so the build and
 * the load run again for the current files.
 */
export function makeEnabledLifecycleState(input: {
  readonly extensionPackage: DiscoveredExtensionPackage
  readonly current: ExtensionLifecycleState | null
  readonly enabled: boolean
  readonly now: number
}) {
  const current = input.current ?? defaultExtensionLifecycleState(input.extensionPackage, input.now)
  if (!input.enabled) {
    return { ...current, enabled: false, updatedAt: input.now } satisfies ExtensionLifecycleState
  }

  const buildFailed = current.buildStatus === OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS.FAILED
  return {
    ...current,
    enabled: true,
    builtInputHash: buildFailed ? null : current.builtInputHash,
    buildStatus: buildFailed ? OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS.NOT_RUN : current.buildStatus,
    loadFailedContentHash: null,
    diagnostics: withoutRetriedFailures(current),
    updatedAt: input.now,
  } satisfies ExtensionLifecycleState
}
