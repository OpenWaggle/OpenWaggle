import type { ExtensionBrokerTransport } from '@shared/extension-sdk-core'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import { activateTrustedMainExtension } from '../extensions/trusted-main-activation'
import {
  hasTrustedMainRuntime,
  type TrustedMainExtensionModuleLoader,
} from '../extensions/trusted-main-runtime'
import type { DiscoveredExtensionPackage, ExtensionLifecycleState } from '../extensions/types'
import type { ActiveProjectChangeService } from '../ports/active-project-change-service'
import type { DocsBundleService } from '../ports/docs-bundle-service'
import type { ExtensionLifecycleRepository } from '../ports/extension-lifecycle-repository'
import { ExtensionMemoryProviderRegistry } from '../ports/extension-memory-provider-registry'
import type { ExtensionManagerService } from '../ports/extension-manager-service'
import type { ExtensionProjectOverridesRepository } from '../ports/extension-project-overrides-repository'
import { ExtensionSqliteHost } from '../ports/extension-sqlite-host'
import type { ExtensionStorageRepository } from '../ports/extension-storage-repository'
import type { SessionProjectionRepository } from '../ports/session-projection-repository'
import type { SessionRepository } from '../ports/session-repository'
import type { SessionResourceRepository } from '../ports/session-resource-repository'
import type { ThinkingLevelDefaultService } from '../ports/thinking-level-default-service'
import { AppLogger } from '../services/logger-service'
import { SettingsService } from '../services/settings-service'
import { invokeExtensionCapability } from './extension-capability-broker-service'
import { clearCachedPackageContributionRegistrations } from './extension-contribution-registry-cache'
import {
  describeTrustedMainActivationCause,
  recordTrustedMainActivationCauseFailureResult,
  recordTrustedMainActivationFailureResult,
} from './extension-trusted-main-activation-failure'
import {
  deactivateTrustedMainActivationKeys as deactivateTrustedMainActivationKeysInState,
  deactivateTrustedMainExtensionPackage as deactivateTrustedMainExtensionPackageInState,
  getActiveTrustedMainActivation,
  listTrustedMainActivationKeys,
  setActiveTrustedMainActivation,
  trustedMainActivationKey,
} from './extension-trusted-main-activation-state'
import { loadRuntimeEnabledTrustedMainPackages } from './extension-trusted-main-selection-service'
import type * as Context from 'effect/Context'

export {
  clearTrustedMainExtensionActivationsForTests,
  getTrustedMainExtensionActivationCountForTests,
} from './extension-trusted-main-activation-state'

export type TrustedMainActivationBaseServices =
  | AppLogger
  | DocsBundleService
  | ExtensionLifecycleRepository
  | ExtensionManagerService
  | ExtensionProjectOverridesRepository
  | ExtensionStorageRepository
  | SessionProjectionRepository
  | SessionRepository
  | SessionResourceRepository
  | SettingsService
  | ThinkingLevelDefaultService

export type TrustedMainActivationServices =
  | TrustedMainActivationBaseServices
  | ActiveProjectChangeService

export interface TrustedMainActivationDependencies {
  readonly loadModule?: TrustedMainExtensionModuleLoader
  readonly now?: () => number
}

export type TrustedMainActivationStatus = 'activated' | 'already-active' | 'failed' | 'skipped'

export interface TrustedMainActivationResult {
  readonly extensionId: string
  readonly status: TrustedMainActivationStatus
  readonly errorMessage?: string
}

const EMPTY_TRUSTED_MAIN_ACTIVATION_RESULTS: readonly TrustedMainActivationResult[] = []

function currentTimestamp(dependencies: TrustedMainActivationDependencies) {
  return dependencies.now?.() ?? Date.now()
}

function makeBrokerTransport(services: Context.Context<TrustedMainActivationServices>) {
  const runBroker = Effect.runPromiseWith(services)
  return ((invocation) =>
    runBroker(invokeExtensionCapability(invocation))) satisfies ExtensionBrokerTransport
}

function clearTrustedMainContributionRegistrations(
  extensionPackages: readonly DiscoveredExtensionPackage[],
) {
  return Effect.sync(() => {
    for (const extensionPackage of extensionPackages) {
      clearCachedPackageContributionRegistrations(extensionPackage)
    }
  })
}

/**
 * Closes the databases the stopped packages hold (ADR 0097): a disabled, removed or updated
 * extension, or one a project turned off, keeps no file open. Memory providers leave with the
 * extension's own cleanup (`activateTrustedMainExtension`). Runtimes with no SQLite host have none.
 */
function releaseExtensionDatabases(extensionPackages: readonly DiscoveredExtensionPackage[]) {
  return Effect.gen(function* () {
    const sqlite = yield* Effect.serviceOption(ExtensionSqliteHost)
    if (Option.isNone(sqlite)) return
    yield* Effect.forEach(
      extensionPackages,
      (extensionPackage) =>
        sqlite.value.closeAllForOwner({
          extensionId: extensionPackage.id,
          packageScope: extensionPackage.scope,
        }),
      { discard: true },
    )
  })
}

function deactivateTrustedMainActivationKeys(activationKeys: readonly string[]) {
  return Effect.gen(function* () {
    const deactivatedPackages = yield* deactivateTrustedMainActivationKeysInState(activationKeys)
    yield* releaseExtensionDatabases(deactivatedPackages)
    yield* clearTrustedMainContributionRegistrations(deactivatedPackages)
  })
}

export function deactivateTrustedMainExtensionPackage(
  extensionPackage: DiscoveredExtensionPackage,
) {
  return Effect.gen(function* () {
    const deactivatedPackages =
      yield* deactivateTrustedMainExtensionPackageInState(extensionPackage)
    // The package itself too: an extension with no main-process module opens databases from a frame.
    yield* releaseExtensionDatabases([extensionPackage, ...deactivatedPackages])
    yield* clearTrustedMainContributionRegistrations(deactivatedPackages)
  })
}

export function activateTrustedMainExtensionPackage(
  input: {
    readonly extensionPackage: DiscoveredExtensionPackage
    readonly lifecycle: ExtensionLifecycleState
    readonly activationProjectPath?: string | null
  },
  dependencies: TrustedMainActivationDependencies = {},
) {
  return Effect.gen(function* () {
    const extensionPackage = input.extensionPackage
    const contentHash = extensionPackage.contentHash
    if (!hasTrustedMainRuntime(extensionPackage) || contentHash === null) {
      return {
        extensionId: extensionPackage.id,
        status: 'skipped',
      } satisfies TrustedMainActivationResult
    }

    const activationKey = trustedMainActivationKey({
      extensionPackage,
      activationProjectPath: input.activationProjectPath ?? null,
    })
    const active = getActiveTrustedMainActivation(activationKey)
    if (active?.contentHash === contentHash) {
      return {
        extensionId: extensionPackage.id,
        status: 'already-active',
      } satisfies TrustedMainActivationResult
    }

    yield* deactivateTrustedMainExtensionPackage(extensionPackage)

    const services = yield* Effect.context<TrustedMainActivationServices>()
    const transport = makeBrokerTransport(services)
    const memoryRegistry = yield* Effect.serviceOption(ExtensionMemoryProviderRegistry)
    const activation = yield* Effect.tryPromise({
      try: () =>
        activateTrustedMainExtension({
          extensionPackage,
          contentHash,
          transport,
          ...(Option.isSome(memoryRegistry) ? { memoryRegistry: memoryRegistry.value } : {}),
          ...(dependencies.loadModule !== undefined ? { loadModule: dependencies.loadModule } : {}),
        }),
      catch: (error) => error,
    }).pipe(
      Effect.catch((error) =>
        Effect.gen(function* () {
          yield* clearTrustedMainContributionRegistrations([extensionPackage])
          return yield* recordTrustedMainActivationFailureResult({
            extensionPackage,
            lifecycle: input.lifecycle,
            error,
            now: currentTimestamp(dependencies),
          })
        }),
      ),
    )

    if ('status' in activation) {
      return activation
    }

    setActiveTrustedMainActivation({
      activationKey,
      extensionPackage,
      contentHash,
      cleanup: activation.cleanup,
    })

    return {
      extensionId: extensionPackage.id,
      status: 'activated',
    } satisfies TrustedMainActivationResult
  })
}

function activateTrustedMainExtensionPackageSafely(
  input: {
    readonly extensionPackage: DiscoveredExtensionPackage
    readonly lifecycle: ExtensionLifecycleState
    readonly activationProjectPath?: string | null
  },
  dependencies: TrustedMainActivationDependencies,
) {
  return activateTrustedMainExtensionPackage(input, dependencies).pipe(
    Effect.catchCause((cause) =>
      recordTrustedMainActivationCauseFailureResult({
        extensionPackage: input.extensionPackage,
        lifecycle: input.lifecycle,
        cause,
        now: currentTimestamp(dependencies),
      }),
    ),
  )
}

export function activateTrustedMainExtensionsForProject(
  projectPath: string | null,
  dependencies: TrustedMainActivationDependencies = {},
) {
  return reconcileTrustedMainExtensionsForProject(projectPath, dependencies)
}

export function reconcileTrustedMainExtensionsForProject(
  projectPath: string | null,
  dependencies: TrustedMainActivationDependencies = {},
) {
  return Effect.gen(function* () {
    const enabledPackages = yield* loadRuntimeEnabledTrustedMainPackages(projectPath)
    const enabledActivationKeys = new Set(
      enabledPackages.map((enabledPackage) =>
        trustedMainActivationKey({
          extensionPackage: enabledPackage.extensionPackage,
          activationProjectPath: projectPath,
        }),
      ),
    )
    const staleActivationKeys = listTrustedMainActivationKeys().filter(
      (activationKey) => !enabledActivationKeys.has(activationKey),
    )

    yield* deactivateTrustedMainActivationKeys(staleActivationKeys)

    return yield* Effect.forEach(enabledPackages, (enabledPackage) =>
      activateTrustedMainExtensionPackageSafely(
        { ...enabledPackage, activationProjectPath: projectPath },
        dependencies,
      ),
    )
  })
}

export function activateTrustedMainExtensionsForActiveProject(
  dependencies: TrustedMainActivationDependencies = {},
) {
  return Effect.gen(function* () {
    const settings = yield* SettingsService
    const projectPath = (yield* settings.get()).projectPath
    return yield* reconcileTrustedMainExtensionsForProject(projectPath, dependencies)
  })
}

export function activateTrustedMainExtensionsForActiveProjectSafely(
  dependencies: TrustedMainActivationDependencies = {},
) {
  return activateTrustedMainExtensionsForActiveProject(dependencies).pipe(
    Effect.catchCause((cause) =>
      Effect.gen(function* () {
        const logger = yield* AppLogger
        yield* logger.warn(
          'extension-trusted-main',
          'Skipped trusted main extension startup after activation failure',
          { error: describeTrustedMainActivationCause(cause) },
        )
        return EMPTY_TRUSTED_MAIN_ACTIVATION_RESULTS
      }),
    ),
  )
}
