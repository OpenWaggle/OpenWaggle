import type {
  SyntaxResourceCatalog,
  SyntaxThemeImportPreview,
} from '@shared/types/syntax-resources'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import type { PlatformError } from 'effect/PlatformError'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { sha256 } from './platform/hashing'
import { SYNTAX_IMPORT_RESOURCE_KIND_LIMIT } from './syntax-resource-import-utils'
import {
  INSTALLED_RESOURCE_CATALOG_MAX_BYTES,
  INSTALLED_RESOURCE_FILE_LIMIT,
  isSyntaxAppearanceResource,
  isSyntaxLanguageResource,
  isSyntaxThemeResource,
  persistedResources,
} from './syntax-resource-persistence-read'
import {
  mergeSyntaxResourceCatalogs,
  readProjectSyntaxCatalog,
  type SyntaxSourceParser,
} from './syntax-resource-project-catalog'

const JSON_INDENT_SPACES = 2
const INSTALLED_RESOURCE_KINDS = ['themes', 'languages', 'appearances'] as const

const resourceDirectoryTails = new Map<string, Promise<void>>()

async function withSyntaxResourceDirectoryLock<T>(
  resourcesDirectory: string,
  operation: () => Promise<T>,
) {
  const lockKey = platformPath().resolve(resourcesDirectory)
  const previous = resourceDirectoryTails.get(lockKey) ?? Promise.resolve()
  const result = previous.then(operation, operation)
  const settled = result.then(
    () => undefined,
    () => undefined,
  )
  resourceDirectoryTails.set(lockKey, settled)
  try {
    return await result
  } finally {
    if (resourceDirectoryTails.get(lockKey) === settled) {
      resourceDirectoryTails.delete(lockKey)
    }
  }
}

function resourceFileName(resourceId: string) {
  return `${sha256(resourceId, 'hex')}.json`
}

/** `effect`, with a missing path read as success. */
function ignoringNotFound(effect: Effect.Effect<void, PlatformError>) {
  return effect.pipe(
    Effect.catch((error) => (error.reason._tag === 'NotFound' ? Effect.void : Effect.fail(error))),
  )
}

function jsonNames(fs: FileSystem.FileSystem, directory: string) {
  return Effect.map(fs.readDirectory(directory), (names) =>
    names.filter((entry) => entry.endsWith('.json')),
  )
}

function assertInstalledResourceCapacity(directory: string, resourceIds: readonly string[]) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const resultingNames = new Set(yield* jsonNames(fs, directory))
    for (const resourceId of resourceIds) resultingNames.add(resourceFileName(resourceId))
    if (resultingNames.size > INSTALLED_RESOURCE_FILE_LIMIT) {
      return yield* Effect.fail(
        new Error('Installing this import would exceed the syntax resource library limit.'),
      )
    }
  })
}

function assertStagedInstalledResourceCatalogByteCapacity(stagingDirectory: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const byteTotals = yield* Effect.forEach(
      INSTALLED_RESOURCE_KINDS,
      (kind) =>
        Effect.gen(function* () {
          const directory = path.join(stagingDirectory, kind)
          const names = yield* jsonNames(fs, directory)
          const sizes = yield* Effect.forEach(
            names,
            (name) => fs.stat(path.join(directory, name)),
            { concurrency: 'unbounded' },
          )
          return sizes.reduce((total, stats) => total + Number(stats.size), 0)
        }),
      { concurrency: 'unbounded' },
    )
    const serializedBytes = byteTotals.reduce((total, kindTotal) => total + kindTotal, 0)
    if (serializedBytes > INSTALLED_RESOURCE_CATALOG_MAX_BYTES) {
      return yield* Effect.fail(
        new Error('Installing this import would exceed the syntax resource aggregate byte limit.'),
      )
    }
  })
}

function readInstalledResourceCatalog(resourcesDirectory: string) {
  return Effect.gen(function* () {
    const path = yield* Path.Path
    const budget = { remainingBytes: INSTALLED_RESOURCE_CATALOG_MAX_BYTES }
    const themes = yield* persistedResources(
      path.join(resourcesDirectory, 'themes'),
      isSyntaxThemeResource,
      budget,
    )
    const languages = yield* persistedResources(
      path.join(resourcesDirectory, 'languages'),
      isSyntaxLanguageResource,
      budget,
    )
    const appearances = yield* persistedResources(
      path.join(resourcesDirectory, 'appearances'),
      isSyntaxAppearanceResource,
      budget,
    )
    return { themes, languages, appearances } satisfies SyntaxResourceCatalog
  })
}

export async function applySyntaxThemePreview(
  resourcesDirectory: string,
  preview: SyntaxThemeImportPreview,
) {
  return withSyntaxResourceDirectoryLock(resourcesDirectory, () =>
    applySyntaxThemePreviewLocked(resourcesDirectory, preview),
  )
}

function assertPreviewResourceLimits(preview: SyntaxThemeImportPreview) {
  for (const resources of [preview.themes, preview.languages, preview.appearances]) {
    if (resources.length > SYNTAX_IMPORT_RESOURCE_KIND_LIMIT) {
      throw new Error('A syntax import contains too many resources of one kind.')
    }
    const identities = new Set<string>()
    for (const resource of resources) {
      if (identities.has(resource.id)) {
        throw new Error(`A syntax import declares the identity more than once: ${resource.id}`)
      }
      identities.add(resource.id)
    }
  }
}

async function applySyntaxThemePreviewLocked(
  resourcesDirectory: string,
  preview: SyntaxThemeImportPreview,
) {
  assertPreviewResourceLimits(preview)
  await runPlatformEffect(installPreview(resourcesDirectory, preview))
}

function stagePreview(stagingDirectory: string, preview: SyntaxThemeImportPreview) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    yield* fs.makeDirectory(stagingDirectory, { recursive: true })
    const resourcesByKind = [
      ['themes', preview.themes],
      ['languages', preview.languages],
      ['appearances', preview.appearances],
    ] as const
    yield* Effect.forEach(
      resourcesByKind,
      ([kind, resources]) =>
        Effect.gen(function* () {
          const directory = path.join(stagingDirectory, kind)
          yield* fs.makeDirectory(directory, { recursive: true })
          yield* assertInstalledResourceCapacity(
            directory,
            resources.map((resource) => resource.id),
          )
          yield* Effect.forEach(
            resources,
            (resource) =>
              fs.writeFileString(
                path.join(directory, resourceFileName(resource.id)),
                `${JSON.stringify(resource, null, JSON_INDENT_SPACES)}\n`,
                { flag: 'w' },
              ),
            { concurrency: 'unbounded', discard: true },
          )
        }),
      { concurrency: 'unbounded', discard: true },
    )
    yield* assertStagedInstalledResourceCatalogByteCapacity(stagingDirectory)
  })
}

function installPreview(resourcesDirectory: string, preview: SyntaxThemeImportPreview) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const transactionId = globalThis.crypto.randomUUID()
    const stagingDirectory = `${resourcesDirectory}.staging-${transactionId}`
    const backupDirectory = `${resourcesDirectory}.backup-${transactionId}`
    let originalMoved = false
    let retainBackup = false
    yield* fs.makeDirectory(path.dirname(resourcesDirectory), { recursive: true })
    const install = Effect.gen(function* () {
      yield* ignoringNotFound(fs.copy(resourcesDirectory, stagingDirectory, { overwrite: false }))
      yield* stagePreview(stagingDirectory, preview)
      yield* ignoringNotFound(
        Effect.map(fs.rename(resourcesDirectory, backupDirectory), () => {
          originalMoved = true
        }),
      )
      yield* fs.rename(stagingDirectory, resourcesDirectory)
      originalMoved = false
      yield* fs.remove(backupDirectory, { recursive: true, force: true })
    })
    const rollBack = (error: Error) =>
      Effect.gen(function* () {
        if (!originalMoved) return yield* Effect.fail(error)
        const restored = yield* Effect.exit(fs.rename(backupDirectory, resourcesDirectory))
        if (Exit.isFailure(restored)) {
          retainBackup = true
          return yield* Effect.fail(
            new Error(
              `Syntax resource installation failed (${error.message}) and automatic rollback also failed. The previous library was retained at ${backupDirectory}`,
              { cause: Cause.squash(restored.cause) },
            ),
          )
        }
        originalMoved = false
        return yield* Effect.fail(error)
      })
    const outcome = yield* Effect.exit(install.pipe(Effect.catch(rollBack)))
    if (retainBackup) {
      // Preserve the recovery error and its retained backup even if staging cleanup also fails.
      yield* Effect.ignore(fs.remove(stagingDirectory, { recursive: true, force: true }))
    } else {
      yield* Effect.all(
        [
          fs.remove(stagingDirectory, { recursive: true, force: true }),
          fs.remove(backupDirectory, { recursive: true, force: true }),
        ],
        { concurrency: 'unbounded', discard: true },
      )
    }
    return yield* outcome
  })
}

export async function listInstalledSyntaxResources(
  resourcesDirectory: string,
  projectPath: string | null | undefined,
  parseSource: SyntaxSourceParser,
) {
  const globalResources = await withSyntaxResourceDirectoryLock(resourcesDirectory, () =>
    runPlatformEffect(readInstalledResourceCatalog(resourcesDirectory)),
  )
  if (!projectPath) return globalResources
  return mergeSyntaxResourceCatalogs(
    globalResources,
    await readProjectSyntaxCatalog(projectPath, parseSource),
  )
}

export async function removeInstalledSyntaxTheme(resourcesDirectory: string, resourceId: string) {
  return withSyntaxResourceDirectoryLock(resourcesDirectory, () =>
    removeInstalledSyntaxThemeLocked(resourcesDirectory, resourceId),
  )
}

async function removeInstalledSyntaxThemeLocked(resourcesDirectory: string, resourceId: string) {
  const { themes, languages, appearances } = await runPlatformEffect(
    readInstalledResourceCatalog(resourcesDirectory),
  )
  const theme = themes.find((resource) => resource.id === resourceId)
  const language = languages.find((resource) => resource.id === resourceId)
  const appearance = appearances.find((resource) => resource.id === resourceId)
  const target = theme ?? language ?? appearance
  if (target?.scope !== 'user') {
    throw new Error('Only user-imported syntax resources can be removed.')
  }
  const kind = theme ? 'themes' : language ? 'languages' : 'appearances'
  await runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      yield* fs.remove(path.join(resourcesDirectory, kind, resourceFileName(target.id)))
    }),
  )
}
