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
import { ExtensionManagerService } from '../ports/extension-manager-service'
import { ExtensionPackageFetcher } from '../ports/extension-package-fetcher'
import { clearCachedPackageContributionRegistrations } from './extension-contribution-registry-cache'
import { missingFolderHint, scopeKey } from './extension-install-model'
import { deactivateTrustedMainExtensionPackage } from './extension-trusted-main-activation-service'

/**
 * Puts an extension's files in place for an install or an update (issue #671): links a folder,
 * or fetches npm or git or unpacks a zip into a staging folder and copies the package to
 * `<root>/<id>`, then records the source. The lifecycle record is the caller's to change.
 */

function projectPathOf(scope: ExtensionPackageScope) {
  return scope.kind === OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND ? scope.projectPath : null
}

export function listScopePackages(scope: ExtensionPackageScope) {
  return Effect.gen(function* () {
    const manager = yield* ExtensionManagerService
    const packages = yield* manager.listPackages({ projectPath: projectPathOf(scope) })
    const key = scopeKey(scope)
    return packages.filter((extensionPackage) => scopeKey(extensionPackage.scope) === key)
  })
}

export function findScopePackage(scope: ExtensionPackageScope, extensionId: string) {
  return Effect.map(
    listScopePackages(scope),
    (packages) => packages.find((extensionPackage) => extensionPackage.id === extensionId) ?? null,
  )
}

/** Stops what the package runs and forgets its contributions before its files change. */
export function releasePackage(extensionPackage: DiscoveredExtensionPackage | null) {
  return Effect.gen(function* () {
    if (extensionPackage === null) return
    clearCachedPackageContributionRegistrations(extensionPackage)
    yield* deactivateTrustedMainExtensionPackage(extensionPackage)
  })
}

interface StagedInstall {
  readonly staged: StagedExtensionPackage
  readonly record: Omit<ExtensionInstallRecord, 'installedAt' | 'updatedAt'>
}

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

function linkFolder(request: InstallRequest & { readonly source: { readonly kind: 'folder' } }) {
  return Effect.gen(function* () {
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
    const previousPackage = yield* findScopePackage(request.scope, staged.id)
    yield* releasePackage(previousPackage)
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
    return { staged, previousPackage }
  })
}

function stageSource(
  request: InstallRequest & {
    readonly source: Exclude<ExtensionInstallSource, { kind: 'folder' }>
  },
  stagingDirectory: string,
) {
  return Effect.gen(function* () {
    const repository = yield* ExtensionInstallRepository
    const source = request.source
    if (source.kind === 'zip') {
      const zipPath = yield* repository.resolveLocalSource({
        path: source.path,
        ...(request.workingDirectory === undefined
          ? {}
          : { workingDirectory: request.workingDirectory }),
        expect: 'file',
      })
      yield* repository.unpackZip({ zipPath, destination: stagingDirectory })
      const staged = yield* repository.readPackage({
        directory: stagingDirectory,
        label: zipPath,
        allowOneTopLevelFolder: true,
      })
      return {
        staged,
        hoistedDependenciesRoot: null,
        record: { kind: 'zip', source: zipPath, pinned: false, repository: staged.repository },
      } as const
    }
    const fetcher = yield* ExtensionPackageFetcher
    const fetched = yield* fetcher.fetch({
      kind: source.kind,
      source: source.piSource,
      stagingDirectory,
    })
    const staged = yield* repository.readPackage({
      directory: fetched.packageRoot,
      label: source.source,
      allowOneTopLevelFolder: false,
    })
    return {
      staged,
      hoistedDependenciesRoot: fetched.hoistedDependenciesRoot,
      record: {
        kind: source.kind,
        source: source.source,
        pinned: source.pinned,
        // A git extension lives in the repository it was cloned from.
        repository: source.kind === 'git' ? source.repositoryUrl : staged.repository,
      },
    } as const
  })
}

function copySource(
  request: InstallRequest & {
    readonly source: Exclude<ExtensionInstallSource, { kind: 'folder' }>
  },
) {
  return Effect.gen(function* () {
    const repository = yield* ExtensionInstallRepository
    return yield* repository.withStagingDirectory(request.scope, (stagingDirectory) =>
      Effect.gen(function* () {
        const fetched = yield* stageSource(request, stagingDirectory)
        const { staged } = fetched
        yield* requireExpectedId(request, staged)
        const records = yield* repository.listRecords(request.scope)
        const previous = records[staged.id]
        yield* refuseUnrecordedPackage({
          scope: request.scope,
          extensionId: staged.id,
          record: previous,
        })
        const previousPackage = yield* findScopePackage(request.scope, staged.id)
        yield* releasePackage(previousPackage)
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
        return { staged, previousPackage }
      }),
    )
  })
}

/** Places the package and records its source; the lifecycle record is the caller's. */
export function placeSource(request: InstallRequest) {
  const { source } = request
  return source.kind === 'folder'
    ? linkFolder({ ...request, source })
    : copySource({ ...request, source })
}
