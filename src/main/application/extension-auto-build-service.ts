import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import * as Effect from 'effect/Effect'
import * as Semaphore from 'effect/Semaphore'
import { defaultExtensionLifecycleState } from '../extensions/lifecycle-defaults'
import { isExtensionBuildPending, isExtensionTurnedOn } from '../extensions/runtime-eligibility'
import type {
  DiscoveredExtensionPackage,
  ExtensionDiagnostic,
  ExtensionLifecycleState,
} from '../extensions/types'
import { ExtensionBuildRunner, type ExtensionBuildRunResult } from '../ports/extension-build-runner'
import {
  ExtensionLifecycleRepository,
  type ExtensionLifecycleRepositoryShape,
} from '../ports/extension-lifecycle-repository'
import {
  ExtensionManagerService,
  type ExtensionManagerServiceShape,
  type ListExtensionPackagesInput,
} from '../ports/extension-manager-service'
import {
  buildArtifactsInvalidDiagnostic,
  buildFailedDiagnostic,
  buildOutputsAreValid,
  EXTENSION_BUILD_SUCCESS_EXIT_CODE,
  makeBuildLog,
} from './extension-build-lifecycle-model'
import { clearCachedPackageContributionRegistrations } from './extension-contribution-registry-cache'
import { findPackage } from './extension-lifecycle-model'

/*
 * A package that must be built on this computer is built when it is found with sources no build
 * has run for yet: after it is installed, and after its files change (ADR 0095). The person is
 * not asked. A failed build is not run again until the sources change, or until the person turns
 * the extension off and on. An extension that is turned off is never built.
 */

const BUILD_DIAGNOSTIC_CODES: ReadonlySet<string> = new Set([
  OPENWAGGLE_EXTENSION.DIAGNOSTIC.CODE.BUILD_FAILED,
  OPENWAGGLE_EXTENSION.DIAGNOSTIC.CODE.BUILD_ARTIFACTS_INVALID,
])

interface AutoBuildServices {
  readonly discovery: ExtensionManagerServiceShape
  readonly lifecycleRepository: ExtensionLifecycleRepositoryShape
  readonly buildRunner: ExtensionBuildRunner['Service']
  readonly buildLock: Semaphore.Semaphore
}

type LifecycleRead =
  | { readonly available: true; readonly lifecycle: ExtensionLifecycleState | null }
  | { readonly available: false }

function readLifecycleForBuild(
  services: AutoBuildServices,
  extensionPackage: DiscoveredExtensionPackage,
) {
  // A record that cannot be read may say the person turned the extension off: do not build.
  return services.lifecycleRepository
    .get({ extensionId: extensionPackage.id, scope: extensionPackage.scope })
    .pipe(
      Effect.map((lifecycle) => {
        const read: LifecycleRead = { available: true, lifecycle }
        return read
      }),
      Effect.catch(() => Effect.succeed<LifecycleRead>({ available: false })),
    )
}

function needsBuild(read: LifecycleRead, extensionPackage: DiscoveredExtensionPackage) {
  return (
    read.available &&
    isExtensionTurnedOn(read.lifecycle) &&
    isExtensionBuildPending({ extensionPackage, lifecycle: read.lifecycle })
  )
}

function runBuildSafely(
  services: AutoBuildServices,
  extensionPackage: DiscoveredExtensionPackage,
  command: string,
) {
  return services.buildRunner.run({ packagePath: extensionPackage.packagePath, command }).pipe(
    Effect.catch((error) =>
      Effect.succeed({
        exitCode: null,
        stdout: '',
        stderr: `The build could not start: ${
          error.cause instanceof Error ? error.cause.message : error.operation
        }`,
      } satisfies ExtensionBuildRunResult),
    ),
  )
}

function buildDiagnostics(input: {
  readonly extensionPackage: DiscoveredExtensionPackage
  readonly rediscovered: DiscoveredExtensionPackage | null
  readonly result: ExtensionBuildRunResult
  readonly inputHash: string
}) {
  if (input.result.exitCode !== EXTENSION_BUILD_SUCCESS_EXIT_CODE) {
    return [
      buildFailedDiagnostic({
        extensionPackage: input.extensionPackage,
        exitCode: input.result.exitCode,
      }),
    ]
  }
  if (!input.rediscovered || !buildOutputsAreValid(input.rediscovered, input.inputHash)) {
    return [buildArtifactsInvalidDiagnostic(input.rediscovered ?? input.extensionPackage)]
  }
  return []
}

function nextLifecycleAfterBuild(input: {
  readonly current: ExtensionLifecycleState
  readonly inputHash: string
  readonly command: string
  readonly result: ExtensionBuildRunResult
  readonly diagnostics: readonly ExtensionDiagnostic[]
  readonly now: number
}) {
  return {
    ...input.current,
    builtInputHash: input.inputHash,
    buildStatus:
      input.diagnostics.length === 0
        ? OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS.SUCCEEDED
        : OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS.FAILED,
    buildLog: makeBuildLog({ command: input.command, ...input.result }),
    diagnostics: [
      ...input.current.diagnostics.filter(
        (diagnostic) => !BUILD_DIAGNOSTIC_CODES.has(diagnostic.code),
      ),
      ...input.diagnostics,
    ],
    updatedAt: input.now,
  } satisfies ExtensionLifecycleState
}

/** Builds one package if it still needs it, under the lock, and says whether a build ran. */
function buildPackage(
  services: AutoBuildServices,
  input: ListExtensionPackagesInput,
  extensionPackage: DiscoveredExtensionPackage,
) {
  return services.buildLock.withPermits(1)(
    Effect.gen(function* () {
      // Another listing may have built it while this one waited for the lock.
      const read = yield* readLifecycleForBuild(services, extensionPackage)
      const buildPlan = extensionPackage.buildPlan
      if (
        !read.available ||
        !needsBuild(read, extensionPackage) ||
        buildPlan?.command == null ||
        buildPlan.inputHash === null
      ) {
        return false
      }

      const result = yield* runBuildSafely(services, extensionPackage, buildPlan.command)
      const rediscovered = yield* services.discovery.listPackages(input).pipe(
        Effect.map((packages) =>
          findPackage(packages, {
            extensionId: extensionPackage.id,
            scope: extensionPackage.scope,
          }),
        ),
        Effect.catch(() => Effect.succeed(null)),
      )
      const now = Date.now()
      const nextLifecycle = nextLifecycleAfterBuild({
        current: read.lifecycle ?? defaultExtensionLifecycleState(extensionPackage, now),
        inputHash: buildPlan.inputHash,
        command: buildPlan.command,
        result,
        diagnostics: buildDiagnostics({
          extensionPackage,
          rediscovered,
          result,
          inputHash: buildPlan.inputHash,
        }),
        now,
      })
      yield* services.lifecycleRepository
        .upsert(nextLifecycle)
        .pipe(Effect.catch(() => Effect.void))
      yield* Effect.sync(() => {
        clearCachedPackageContributionRegistrations(extensionPackage)
      })
      return true
    }),
  )
}

function listPackagesBuildingPending(
  services: AutoBuildServices,
  input: ListExtensionPackagesInput,
) {
  return Effect.gen(function* () {
    const packages = yield* services.discovery.listPackages(input)
    const pending: DiscoveredExtensionPackage[] = []
    for (const extensionPackage of packages) {
      if (extensionPackage.buildPlan?.buildRequired !== true) continue
      const read = yield* readLifecycleForBuild(services, extensionPackage)
      if (needsBuild(read, extensionPackage)) pending.push(extensionPackage)
    }
    if (pending.length === 0) {
      return packages
    }

    const built = yield* Effect.forEach(pending, (extensionPackage) =>
      buildPackage(services, input, extensionPackage),
    )
    return built.some(Boolean) ? yield* services.discovery.listPackages(input) : packages
  })
}

/**
 * Extension discovery that runs the local builds found packages are waiting for before it
 * answers, so every caller sees packages whose builds have run.
 */
export function makeAutoBuildingExtensionManager(discovery: ExtensionManagerServiceShape) {
  return Effect.gen(function* () {
    const services: AutoBuildServices = {
      discovery,
      lifecycleRepository: yield* ExtensionLifecycleRepository,
      buildRunner: yield* ExtensionBuildRunner,
      buildLock: yield* Semaphore.make(1),
    }
    return ExtensionManagerService.of({
      listPackages: (input) => listPackagesBuildingPending(services, input),
    })
  })
}
