import type {
  ExtensionInstallResult,
  ExtensionListInstalledResult,
  ExtensionUninstallResult,
  ExtensionUpdateEntry,
  ExtensionUpdateResult,
} from '@shared/types/extension-install'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import * as Clock from 'effect/Clock'
import * as Effect from 'effect/Effect'
import type { ExtensionPackageScope } from '../extensions/types'
import {
  type ExtensionInstallRecord,
  ExtensionInstallRepository,
} from '../ports/extension-install-repository'
import { ExtensionLifecycleRepository } from '../ports/extension-lifecycle-repository'
import { ExtensionProjectOverridesRepository } from '../ports/extension-project-overrides-repository'
import { clearCachedPackageContributionRegistrations } from './extension-contribution-registry-cache'
import { installedView, parseSource, sourceView } from './extension-install-model'
import {
  findScopePackage,
  findUnbuiltScopePackage,
  listScopePackages,
  placeSource,
  replacePackage,
} from './extension-install-placement'
import { withScopeLock } from './extension-install-scope-lock'
import { forgetExtensionNoteLinkAllows } from './memory/note-links'
import { activateTrustedMainExtensionsForActiveProjectSafely } from './extension-trusted-main-activation-service'

/**
 * Installs extensions from npm, git, a zip or a folder, updates them from the source they came
 * from, and removes them (issue #671, ADR 0096). Installing is trusting: an install turns the
 * extension on by deleting its lifecycle record, with no question asked. An update keeps that
 * record, so an extension the person turned off stays off. A folder install runs from its folder;
 * the others are copied into the scope's extension folder as `<root>/<id>`.
 */

function deleteLifecycle(scope: ExtensionPackageScope, extensionId: string) {
  return Effect.gen(function* () {
    const lifecycleRepository = yield* ExtensionLifecycleRepository
    if (!lifecycleRepository.delete) {
      return yield* Effect.fail(
        new Error('The extension lifecycle store cannot turn an installed extension on.'),
      )
    }
    yield* lifecycleRepository.delete({ extensionId, scope })
  })
}

/** A project install turns the extension back on in that project if it was turned off there. */
function clearProjectDisable(scope: ExtensionPackageScope, extensionId: string) {
  return Effect.gen(function* () {
    if (scope.kind !== OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND) return
    const overrides = yield* ExtensionProjectOverridesRepository
    const current = yield* overrides.get({ extensionId, scope, projectPath: scope.projectPath })
    if (current?.disabled !== true) return
    const now = yield* Clock.currentTimeMillis
    yield* overrides.upsert({ ...current, disabled: false, updatedAt: now })
  })
}

function installedExtension(scope: ExtensionPackageScope, extensionId: string) {
  return Effect.gen(function* () {
    const extensionPackage = yield* findScopePackage(scope, extensionId)
    if (extensionPackage === null) {
      return yield* Effect.fail(
        new Error(`${extensionId} was installed but is not listed in its extension folder.`),
      )
    }
    clearCachedPackageContributionRegistrations(extensionPackage)
    const repository = yield* ExtensionInstallRepository
    const records = yield* repository.listRecords(scope)
    const lifecycleRepository = yield* ExtensionLifecycleRepository
    const lifecycle = yield* lifecycleRepository.get({ extensionId, scope })
    return installedView({
      extensionPackage,
      record: records[extensionId],
      enabled: lifecycle?.enabled !== false,
    })
  })
}

export function installExtension(input: {
  readonly source: string
  readonly scope: ExtensionPackageScope
  readonly workingDirectory?: string
}) {
  return Effect.gen(function* () {
    const source = yield* parseSource(input.source)
    const { staged, previousPackage } = yield* placeSource({ ...input, source }, (placed) =>
      Effect.gen(function* () {
        // Installing is trusting (ADR 0096): the extension is on, whatever was decided before.
        yield* deleteLifecycle(input.scope, placed.staged.id)
        yield* clearProjectDisable(input.scope, placed.staged.id)
        return placed
      }),
    )
    // The folder's lock is released: reading the package may run its local build.
    const viewed = yield* Effect.exit(installedExtension(input.scope, staged.id))
    // Placing the files stopped its main-process code; it starts now, even when the read failed.
    yield* activateTrustedMainExtensionsForActiveProjectSafely()
    const result: ExtensionInstallResult = {
      extension: yield* viewed,
      replaced: previousPackage !== null,
      replacedVersion: previousPackage?.manifest?.version ?? null,
    }
    return result
  })
}

function updateEntry(input: {
  readonly extensionId: string
  readonly record: ExtensionInstallRecord
  readonly scope: ExtensionPackageScope
}) {
  return Effect.gen(function* () {
    const base = { id: input.extensionId, source: sourceView(input.record) }
    const current = yield* findScopePackage(input.scope, input.extensionId)
    const fromVersion = current?.manifest?.version ?? null
    if (input.record.kind === 'folder') {
      return { ...base, status: 'linked', fromVersion, toVersion: fromVersion } as const
    }
    if (input.record.pinned) {
      return { ...base, status: 'pinned', fromVersion, toVersion: fromVersion } as const
    }
    const source = yield* parseSource(input.record.source)
    // The lifecycle record stays: an extension the person turned off stays off.
    const { staged } = yield* placeSource(
      { source, scope: input.scope, expectedId: input.extensionId },
      (placed) => Effect.succeed(placed),
    )
    const status = staged.version === fromVersion ? 'unchanged' : 'updated'
    return { ...base, status, fromVersion, toVersion: staged.version } as const
  }).pipe(
    Effect.catch((error: Error) =>
      Effect.succeed({
        id: input.extensionId,
        source: sourceView(input.record),
        status: 'failed',
        fromVersion: null,
        toVersion: null,
        message: error.message,
      } as const),
    ),
  )
}

export function updateExtensions(input: {
  readonly scope: ExtensionPackageScope
  readonly extensionId?: string
}) {
  // Each extension fetches outside the folder's lock and holds it only to place its files.
  return Effect.gen(function* () {
    const repository = yield* ExtensionInstallRepository
    const records = yield* repository.listRecords(input.scope)
    const requested = input.extensionId
    if (requested !== undefined && records[requested] === undefined) {
      return yield* Effect.fail(
        new Error(
          `${requested} was not installed from a source in this scope, so there is nothing to update it from.`,
        ),
      )
    }
    const targets = Object.entries(records).filter(
      ([extensionId]) => requested === undefined || extensionId === requested,
    )
    const extensions: ExtensionUpdateEntry[] = []
    for (const [extensionId, record] of targets) {
      extensions.push(yield* updateEntry({ extensionId, record, scope: input.scope }))
    }
    if (extensions.some((entry) => entry.status === 'updated' || entry.status === 'unchanged')) {
      // Placing a package stops its main-process code; the new files start now.
      yield* activateTrustedMainExtensionsForActiveProjectSafely()
    }
    const result: ExtensionUpdateResult = { scope: input.scope, extensions }
    return result
  })
}

export function uninstallExtension(input: {
  readonly scope: ExtensionPackageScope
  readonly extensionId: string
}) {
  return withScopeLock(
    input.scope,
    Effect.gen(function* () {
      const repository = yield* ExtensionInstallRepository
      // No build under the lock: the package is read as its files are.
      const extensionPackage = yield* findUnbuiltScopePackage(input.scope, input.extensionId)
      // A removal that fails after the package stopped starts main-process code again.
      return yield* replacePackage(
        extensionPackage,
        Effect.gen(function* () {
          const removed = yield* repository.removePackage(input)
          if (removed.removal === 'missing' && extensionPackage === null) {
            return yield* Effect.fail(
              new Error(`No extension ${input.extensionId} is installed in this scope.`),
            )
          }
          yield* deleteLifecycle(input.scope, input.extensionId)
          yield* forgetExtensionNoteLinkAllows(input.extensionId, input.scope)
          const result: ExtensionUninstallResult = {
            id: input.extensionId,
            scope: input.scope,
            removal: removed.removal === 'unlinked' ? 'unlinked' : 'deleted',
            packagePath: removed.packagePath,
          }
          return result
        }),
      )
    }),
  )
}

export function listInstalledExtensions(input: { readonly scope: ExtensionPackageScope }) {
  return Effect.gen(function* () {
    const packages = yield* listScopePackages(input.scope)
    const repository = yield* ExtensionInstallRepository
    const records = yield* repository.listRecords(input.scope)
    const lifecycleRepository = yield* ExtensionLifecycleRepository
    const lifecycles = yield* lifecycleRepository.list(input.scope)
    const disabled = new Set(
      lifecycles
        .filter((lifecycle) => !lifecycle.enabled)
        .map((lifecycle) => lifecycle.extensionId),
    )
    const result: ExtensionListInstalledResult = {
      scope: input.scope,
      extensions: packages.map((extensionPackage) =>
        installedView({
          extensionPackage,
          record: records[extensionPackage.id],
          enabled: !disabled.has(extensionPackage.id),
        }),
      ),
    }
    return result
  })
}

/**
 * The recorded repository address of the extension `extensionId` in `scope`, for the main process
 * to link to; null when it was placed by hand or its source named none.
 */
export function readInstalledExtensionRepository(input: {
  readonly scope: ExtensionPackageScope
  readonly extensionId: string
}) {
  return Effect.gen(function* () {
    const repository = yield* ExtensionInstallRepository
    const records = yield* repository.listRecords(input.scope)
    return records[input.extensionId]?.repository ?? null
  })
}
