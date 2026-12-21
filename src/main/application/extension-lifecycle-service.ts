import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import type {
  ExtensionSetEnabledInput,
  ExtensionSetProjectDisabledInput,
} from '@shared/types/extensions'
import * as Effect from 'effect/Effect'
import type { DiscoveredExtensionPackage } from '../extensions/types'
import { ExtensionLifecycleRepository } from '../ports/extension-lifecycle-repository'
import { ExtensionManagerService } from '../ports/extension-manager-service'
import { ExtensionProjectOverridesRepository } from '../ports/extension-project-overrides-repository'
import { clearCachedPackageContributionRegistrations } from './extension-contribution-registry-cache'
import {
  findPackage,
  getLifecycleDiscoveryProjectPath,
  getProjectDisabledViewProjectPaths,
  getViewProjectPaths,
  lifecycleKey,
  makeEnabledLifecycleState,
  projectOverrideKey,
} from './extension-lifecycle-model'
import { listExtensionPackagesView } from './extension-manager-view-service'
import {
  activateTrustedMainExtensionsForActiveProjectSafely,
  deactivateTrustedMainExtensionPackage,
} from './extension-trusted-main-activation-service'

/*
 * The person's two choices about a found extension (ADR 0095): turn it off or on, everywhere or
 * for one project. Installing it was trusting it, so there is nothing to approve.
 */

function unregisterPackageContributionState(extensionPackage: DiscoveredExtensionPackage) {
  return Effect.sync(() => {
    clearCachedPackageContributionRegistrations(extensionPackage)
  })
}

function loadPackage(input: {
  readonly extensionId: string
  readonly scope: ExtensionSetEnabledInput['scope']
  readonly projectPath: string | null
}) {
  return Effect.gen(function* () {
    const manager = yield* ExtensionManagerService
    const packages = yield* manager.listPackages({ projectPath: input.projectPath })
    const extensionPackage = findPackage(packages, input)
    if (!extensionPackage) {
      return yield* Effect.fail(
        new Error(`Extension package "${input.extensionId}" was not found.`),
      )
    }
    return extensionPackage
  })
}

export function setExtensionEnabled(input: ExtensionSetEnabledInput) {
  return Effect.gen(function* () {
    const lifecycleRepository = yield* ExtensionLifecycleRepository
    const extensionPackage = yield* loadPackage({
      ...input,
      projectPath: getLifecycleDiscoveryProjectPath(input),
    })
    const current = yield* lifecycleRepository.get(lifecycleKey(input))

    yield* lifecycleRepository.upsert(
      makeEnabledLifecycleState({
        extensionPackage,
        current,
        enabled: input.enabled,
        now: Date.now(),
      }),
    )
    yield* unregisterPackageContributionState(extensionPackage)
    if (input.enabled) {
      yield* activateTrustedMainExtensionsForActiveProjectSafely()
    } else {
      yield* deactivateTrustedMainExtensionPackage(extensionPackage)
    }

    return yield* listExtensionPackagesView({ projectPaths: getViewProjectPaths(input) })
  })
}

export function setExtensionProjectDisabled(input: ExtensionSetProjectDisabledInput) {
  return Effect.gen(function* () {
    if (!input.projectPath) {
      return yield* Effect.fail(
        new Error(OPENWAGGLE_EXTENSION.PROJECT_OVERRIDE.REQUIRED_PROJECT_PATH_ERROR),
      )
    }

    const projectOverridesRepository = yield* ExtensionProjectOverridesRepository
    const extensionPackage = yield* loadPackage(input)
    const key = projectOverrideKey(input)
    const current = yield* projectOverridesRepository.get(key)
    const now = Date.now()

    yield* projectOverridesRepository.upsert({
      extensionId: extensionPackage.id,
      scope: extensionPackage.scope,
      projectPath: input.projectPath,
      disabled: input.disabled,
      createdAt: current?.createdAt ?? now,
      updatedAt: now,
    })
    yield* unregisterPackageContributionState(extensionPackage)
    yield* activateTrustedMainExtensionsForActiveProjectSafely()

    return yield* listExtensionPackagesView({
      projectPaths: getProjectDisabledViewProjectPaths(input),
    })
  })
}
