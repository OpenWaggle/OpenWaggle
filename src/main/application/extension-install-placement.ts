import * as Clock from 'effect/Clock'
import * as Effect from 'effect/Effect'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import type { ExtensionInstallSource } from '../domain/extension-install/install-source'
import type { DiscoveredExtensionPackage, ExtensionPackageScope } from '../extensions/types'
import {
  type ExtensionInstallRecord,
  ExtensionInstallRepository,
  type StagedExtensionPackage,
} from '../ports/extension-install-repository'
import {
  ExtensionManagerService,
  type ExtensionManagerServiceShape,
  ExtensionPackageDiscovery,
} from '../ports/extension-manager-service'
import { clearCachedPackageContributionRegistrations } from './extension-contribution-registry-cache'
import { missingFolderHint, scopeKey } from './extension-install-model'
import { fetchSource } from './extension-install-fetch'
import { withScopeLock } from './extension-install-scope-lock'
import {
  activateTrustedMainExtensionsForActiveProjectSafely,
  deactivateTrustedMainExtensionPackage,
} from './extension-trusted-main-activation-service'

/**
 * Puts an extension's files in place for an install or an update (issue #671): links a folder,
 * or fetches npm or git or unpacks a zip into a staging folder and copies the package to
 * `<root>/<id>`, then records the source. The fetch runs first, can be interrupted and gives up
 * after `INSTALL_FETCH_TIMEOUT_MS`; only placing the files, recording the source and the caller's
 * record changes hold the folder's lock. Nothing under the lock lists packages through the
 * auto-building `ExtensionManagerService`: a build may take 10 minutes and the lock cannot be
 * interrupted, so the caller reads the installed package after the lock is released. The lifecycle
 * record is the caller's to change.
 */

function projectPathOf(scope: ExtensionPackageScope) {
  return scope.kind === OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND ? scope.projectPath : null
}

function packagesInScope(discovery: ExtensionManagerServiceShape, scope: ExtensionPackageScope) {
  return Effect.map(discovery.listPackages({ projectPath: projectPathOf(scope) }), (packages) => {
    const key = scopeKey(scope)
    return packages.filter((extensionPackage) => scopeKey(extensionPackage.scope) === key)
  })
}

function packageWithId(packages: readonly DiscoveredExtensionPackage[], extensionId: string) {
  return packages.find((extensionPackage) => extensionPackage.id === extensionId) ?? null
}

/** The scope's packages, after any pending local build ran. Never call it under the lock. */
export function listScopePackages(scope: ExtensionPackageScope) {
  return Effect.gen(function* () {
    return yield* packagesInScope(yield* ExtensionManagerService, scope)
  })
}

/** The scope's package `extensionId`, after any pending local build ran. Never under the lock. */
export function findScopePackage(scope: ExtensionPackageScope, extensionId: string) {
  return Effect.map(listScopePackages(scope), (packages) => packageWithId(packages, extensionId))
}

/** The scope's package `extensionId` as its files are, with no build: safe under the lock. */
export function findUnbuiltScopePackage(scope: ExtensionPackageScope, extensionId: string) {
  return Effect.gen(function* () {
    const packages = yield* packagesInScope(yield* ExtensionPackageDiscovery, scope)
    return packageWithId(packages, extensionId)
  })
}

/** Stops what the package runs and forgets its contributions before its files change. */
function releasePackage(extensionPackage: DiscoveredExtensionPackage | null) {
  return Effect.gen(function* () {
    if (extensionPackage === null) return
    clearCachedPackageContributionRegistrations(extensionPackage)
    yield* deactivateTrustedMainExtensionPackage(extensionPackage)
  })
}

/**
 * Stops the package being replaced or removed, then runs `place`. When anything fails after the
 * old package stopped, main-process extension code starts again from the files on disk now, so a
 * failed install, update or removal never leaves an extension stopped. On success the caller
 * starts it.
 */
export function replacePackage<A, R>(
  previousPackage: DiscoveredExtensionPackage | null,
  place: Effect.Effect<A, Error, R>,
) {
  const replaced = Effect.andThen(releasePackage(previousPackage), place)
  if (previousPackage === null) return replaced
  return replaced.pipe(
    Effect.onError(() => Effect.asVoid(activateTrustedMainExtensionsForActiveProjectSafely())),
  )
}

interface StagedInstall {
  readonly staged: StagedExtensionPackage
  readonly record: Omit<ExtensionInstallRecord, 'installedAt' | 'updatedAt'>
}

/** The package now in place, and the one it replaced. */
export interface PlacedPackage {
  readonly staged: StagedExtensionPackage
  readonly previousPackage: DiscoveredExtensionPackage | null
}

/**
 * What the caller changes in its records while it still holds the folder's lock. It must not list
 * packages through `ExtensionManagerService`, which may run a build.
 */
type AfterPlace<A, R> = (placed: PlacedPackage) => Effect.Effect<A, Error, R>

export interface InstallRequest {
  readonly source: ExtensionInstallSource
  readonly scope: ExtensionPackageScope
  readonly workingDirectory?: string
  /** An update replaces only this id. */
  readonly expectedId?: string
}

function requireExpectedId(request: InstallRequest, staged: StagedExtensionPackage) {
  if (request.expectedId === undefined || request.expectedId === staged.id) return Effect.void
  return Effect.fail(
    new Error(
      `The source of ${request.expectedId} now holds the extension ${staged.id}. Remove ${request.expectedId} and install the source again.`,
    ),
  )
}

/** An update whose extension was removed while it fetched puts nothing back. */
function requireRecordForUpdate(
  request: InstallRequest,
  extensionId: string,
  record: ExtensionInstallRecord | undefined,
) {
  if (request.expectedId === undefined || record !== undefined) return Effect.void
  return Effect.fail(new Error(`${extensionId} was removed while its update downloaded.`))
}

/** Refuses to overwrite a package someone put in the extension folder by hand. */
function refuseUnrecordedPackage(input: {
  readonly scope: ExtensionPackageScope
  readonly extensionId: string
  readonly record: ExtensionInstallRecord | undefined
}) {
  return Effect.gen(function* () {
    if (input.record !== undefined) return
    const repository = yield* ExtensionInstallRepository
    if (yield* repository.packageDirectoryExists(input)) {
      return yield* Effect.fail(
        new Error(
          `An extension with the id ${input.extensionId} is already in this extension folder and was not installed from a source. Remove it first (openwaggle extensions remove ${input.extensionId}).`,
        ),
      )
    }
  })
}

function saveRecord(input: {
  readonly scope: ExtensionPackageScope
  readonly extensionId: string
  readonly record: StagedInstall['record']
  readonly previous: ExtensionInstallRecord | undefined
}) {
  return Effect.gen(function* () {
    const repository = yield* ExtensionInstallRepository
    const now = new Date(yield* Clock.currentTimeMillis).toISOString()
    yield* repository.saveRecord({
      scope: input.scope,
      extensionId: input.extensionId,
      record: {
        ...input.record,
        installedAt: input.previous?.installedAt ?? now,
        updatedAt: now,
      },
    })
  })
}

function linkFolder<A, R>(
  request: InstallRequest & { readonly source: { readonly kind: 'folder' } },
  afterPlace: AfterPlace<A, R>,
) {
  // Nothing is fetched: the whole link holds the lock.
  return withScopeLock(
    request.scope,
    Effect.gen(function* () {
      const repository = yield* ExtensionInstallRepository
      const folderPath = yield* repository
        .resolveLocalSource({
          path: request.source.path,
          ...(request.workingDirectory === undefined
            ? {}
            : { workingDirectory: request.workingDirectory }),
          expect: 'directory',
        })
        .pipe(Effect.mapError((error) => missingFolderHint(request.source, error)))
      const staged = yield* repository.readPackage({
        directory: folderPath,
        label: folderPath,
        allowOneTopLevelFolder: false,
      })
      yield* requireExpectedId(request, staged)
      const records = yield* repository.listRecords(request.scope)
      const previous = records[staged.id]
      yield* refuseUnrecordedPackage({
        scope: request.scope,
        extensionId: staged.id,
        record: previous,
      })
      const previousPackage = yield* findUnbuiltScopePackage(request.scope, staged.id)
      return yield* replacePackage(
        previousPackage,
        Effect.gen(function* () {
          if (previous !== undefined && previous.kind !== 'folder') {
            yield* repository.removePackage({ scope: request.scope, extensionId: staged.id })
          }
          yield* saveRecord({
            scope: request.scope,
            extensionId: staged.id,
            record: {
              kind: 'folder',
              source: folderPath,
              pinned: false,
              path: folderPath,
              repository: staged.repository,
            },
            previous,
          })
          return yield* afterPlace({ staged, previousPackage })
        }),
      )
    }),
  )
}

function copySource<A, R>(
  request: InstallRequest & {
    readonly source: Exclude<ExtensionInstallSource, { kind: 'folder' }>
  },
  afterPlace: AfterPlace<A, R>,
) {
  return Effect.gen(function* () {
    const repository = yield* ExtensionInstallRepository
    return yield* repository.withStagingDirectory(request.scope, (stagingDirectory) =>
      Effect.gen(function* () {
        const fetched = yield* fetchSource(request, stagingDirectory)
        const { staged } = fetched
        yield* requireExpectedId(request, staged)
        return yield* withScopeLock(
          request.scope,
          Effect.gen(function* () {
            const records = yield* repository.listRecords(request.scope)
            const previous = records[staged.id]
            yield* requireRecordForUpdate(request, staged.id, previous)
            yield* refuseUnrecordedPackage({
              scope: request.scope,
              extensionId: staged.id,
              record: previous,
            })
            const previousPackage = yield* findUnbuiltScopePackage(request.scope, staged.id)
            return yield* replacePackage(
              previousPackage,
              Effect.gen(function* () {
                if (previous?.kind === 'folder') {
                  yield* repository.removePackage({ scope: request.scope, extensionId: staged.id })
                }
                yield* repository.placePackage({
                  scope: request.scope,
                  extensionId: staged.id,
                  packageRoot: staged.packageRoot,
                  hoistedDependenciesRoot: fetched.hoistedDependenciesRoot,
                })
                yield* saveRecord({
                  scope: request.scope,
                  extensionId: staged.id,
                  record: fetched.record,
                  previous,
                })
                return yield* afterPlace({ staged, previousPackage })
              }),
            )
          }),
        )
      }),
    )
  })
}

/**
 * Places the package and records its source, then runs `afterPlace` under the same lock; the
 * lifecycle record is the caller's.
 */
export function placeSource<A, R>(request: InstallRequest, afterPlace: AfterPlace<A, R>) {
  const { source } = request
  return source.kind === 'folder'
    ? linkFolder({ ...request, source }, afterPlace)
    : copySource({ ...request, source }, afterPlace)
}
