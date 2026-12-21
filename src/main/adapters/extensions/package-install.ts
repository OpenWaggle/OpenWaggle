import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import {
  extensionIdSchema,
  extensionRelativePathSchema,
} from '@openwaggle/extension-sdk/internal/manifest-primitives'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import { formatIssues } from '@openwaggle/extension-sdk/internal/schema-issues'
import {
  decodeUnknownResult,
  parseJsonUnknown,
  type Schema,
  safeDecodeUnknown,
} from '@shared/schema'
import { openWaggleExtensionManifestSchema } from '@shared/schemas/extensions'
import type { ExtensionPackageScope } from '../../extensions/types'
import type {
  ExtensionPackageFileWrite,
  ExtensionPackageWriteMode,
  RemoveExtensionPackageInput,
  RemoveExtensionPackageResult,
  WriteExtensionPackageInput,
} from '../../ports/extension-package-repository'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import { isPathInside } from '../../utils/paths'
import { normalizeManifestRelativePath } from './content-hash-input'
import { getProjectExtensionRoot } from './extension-paths'
import { removeInstalledExtensionPackage } from './installed-package-removal'
import { isPlatformFailure } from '../../platform/platform-file-errors'

const EXTENSION_INSTALL_STAGING_DIR = '.openwaggle-extension-installs'
const EXTENSION_INSTALL_BACKUP_SUFFIX = 'backup'

interface FilesystemExtensionPackageRootInput {
  readonly scope: ExtensionPackageScope
  readonly globalRootPath: string
}

interface FilesystemWriteExtensionPackageInput extends WriteExtensionPackageInput {
  readonly globalRootPath: string
}

interface FilesystemRemoveExtensionPackageInput extends RemoveExtensionPackageInput {
  readonly globalRootPath: string
}

interface NormalizedPackageFileWrite extends ExtensionPackageFileWrite {
  readonly normalizedRelativePath: string
}

/** Why `value` fails the manifest's own rule for it, or null when it passes. */
function manifestRuleFailure(schema: Schema.Codec<string>, value: string) {
  const result = decodeUnknownResult(schema, value)
  if (result._tag === 'Success') return null
  return formatIssues(result.failure.issue)
    .map((issue) => issue.message)
    .join(' ')
}

function validateExtensionId(extensionId: string) {
  const failure = manifestRuleFailure(extensionIdSchema, extensionId)
  if (failure !== null) {
    throw new Error(`Invalid extension id "${extensionId}": ${failure}`)
  }
}

function extensionRootPath(input: FilesystemExtensionPackageRootInput) {
  return input.scope.kind === OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND
    ? input.globalRootPath
    : getProjectExtensionRoot(input.scope.projectPath)
}

export function extensionPackagePath(input: {
  readonly extensionId: string
  readonly scope: ExtensionPackageScope
  readonly globalRootPath: string
}) {
  validateExtensionId(input.extensionId)

  const path = platformPath()
  const rootPath = path.resolve(extensionRootPath(input))
  const packagePath = path.resolve(rootPath, input.extensionId)
  if (!isPathInside(rootPath, packagePath)) {
    throw new Error(`Extension package path escapes extension root: ${input.extensionId}`)
  }

  return {
    rootPath,
    packagePath,
    manifestPath: path.join(packagePath, OPENWAGGLE_EXTENSION.MANIFEST_FILE),
  }
}

function validateRelativePath(relativePath: string) {
  const failure = manifestRuleFailure(extensionRelativePathSchema, relativePath)
  if (failure !== null) {
    throw new Error(`Invalid extension package file path "${relativePath}": ${failure}`)
  }
  return normalizeManifestRelativePath(relativePath)
}

function normalizePackageFiles(files: readonly ExtensionPackageFileWrite[]) {
  if (files.length === 0) {
    throw new Error('Extension package writes must include at least one file.')
  }

  const seenRelativePaths = new Set<string>()
  const normalizedFiles: NormalizedPackageFileWrite[] = []
  let manifestIncluded = false

  for (const file of files) {
    const normalizedRelativePath = validateRelativePath(file.relativePath)
    if (seenRelativePaths.has(normalizedRelativePath)) {
      throw new Error(`Duplicate extension package file path "${normalizedRelativePath}".`)
    }
    seenRelativePaths.add(normalizedRelativePath)
    if (normalizedRelativePath === OPENWAGGLE_EXTENSION.MANIFEST_FILE) {
      manifestIncluded = true
    }
    normalizedFiles.push({ ...file, normalizedRelativePath })
  }

  if (!manifestIncluded) {
    throw new Error(`Extension package writes must include ${OPENWAGGLE_EXTENSION.MANIFEST_FILE}.`)
  }

  return normalizedFiles.sort((left, right) =>
    left.normalizedRelativePath.localeCompare(right.normalizedRelativePath),
  )
}

function validatePackageManifestIdentity(input: {
  readonly extensionId: string
  readonly files: readonly NormalizedPackageFileWrite[]
}) {
  const manifestFile = input.files.find(
    (file) => file.normalizedRelativePath === OPENWAGGLE_EXTENSION.MANIFEST_FILE,
  )
  if (!manifestFile) {
    throw new Error(`Extension package writes must include ${OPENWAGGLE_EXTENSION.MANIFEST_FILE}.`)
  }

  let parsedManifest: unknown
  try {
    parsedManifest = parseJsonUnknown(manifestFile.content)
  } catch {
    throw new Error(
      `Extension package writes must include a valid ${OPENWAGGLE_EXTENSION.MANIFEST_FILE} manifest.`,
    )
  }

  const decoded = safeDecodeUnknown(openWaggleExtensionManifestSchema, parsedManifest)
  if (!decoded.success) {
    throw new Error(
      `Extension package writes must include a valid ${OPENWAGGLE_EXTENSION.MANIFEST_FILE} manifest. ${decoded.issues.join('; ')}`,
    )
  }
  if (decoded.data.id !== input.extensionId) {
    throw new Error(
      `Extension package manifest id must match requested extension id. Expected "${input.extensionId}", received "${decoded.data.id}".`,
    )
  }
}

/** Whether anything is at `filePath`; a failure other than a missing path stays a failure. */
function pathExists(filePath: string) {
  return FileSystem.FileSystem.use((fs) => fs.stat(filePath)).pipe(
    Effect.as(true),
    Effect.catchIf(
      (error) => isPlatformFailure(error, 'NotFound'),
      () => Effect.succeed(false),
    ),
  )
}

/** `replace` creates the package or replaces the one there, as an install does. */
type PackageReplacementMode = ExtensionPackageWriteMode | 'replace'

function writeModeRefusal(input: {
  readonly mode: PackageReplacementMode
  readonly packagePath: string
  readonly exists: boolean
}) {
  if (input.mode === 'create' && input.exists) {
    return new Error(`Extension package already exists: ${input.packagePath}`)
  }
  if (input.mode === 'update' && !input.exists) {
    return new Error(`Extension package does not exist: ${input.packagePath}`)
  }
  return null
}

export function installStagingRoot(rootPath: string) {
  const path = platformPath()
  return path.join(path.dirname(rootPath), EXTENSION_INSTALL_STAGING_DIR)
}

export function installStagingPath(input: {
  readonly stagingRoot: string
  readonly extensionId: string
  readonly label: string
}) {
  return platformPath().join(
    input.stagingRoot,
    `${input.extensionId}-${globalThis.crypto.randomUUID()}-${input.label}`,
  )
}

function writePackageFiles(stagingPath: string, files: readonly NormalizedPackageFileWrite[]) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const resolvedStagingPath = path.resolve(stagingPath)
    for (const file of files) {
      const filePath = path.resolve(resolvedStagingPath, file.normalizedRelativePath)
      if (!isPathInside(resolvedStagingPath, filePath)) {
        return yield* Effect.fail(
          new Error(`Extension package file path escapes staging root: ${file.relativePath}`),
        )
      }
      yield* fs.makeDirectory(path.dirname(filePath), { recursive: true })
      yield* fs.writeFileString(filePath, file.content)
    }
  })
}

function restoreBackup(input: { readonly packagePath: string; readonly backupPath: string }) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    if (yield* pathExists(input.backupPath)) {
      yield* fs.remove(input.packagePath, { recursive: true, force: true })
      yield* fs.rename(input.backupPath, input.packagePath)
    }
  })
}

/**
 * Builds the package in a staging folder beside the extension root (`fill`), then moves it to
 * `packagePath`. A package already there is moved aside first and put back if the move fails, so
 * the folder holds the old package or the new one, never half of each.
 */
export function replaceExtensionPackageDirectory<E, R>(input: {
  readonly mode: PackageReplacementMode
  readonly extensionId: string
  readonly rootPath: string
  readonly packagePath: string
  readonly fill: (stagingPath: string) => Effect.Effect<void, E, R>
}) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    yield* fs.makeDirectory(input.rootPath, { recursive: true })
    const exists = yield* pathExists(input.packagePath)
    const refusal = writeModeRefusal({ mode: input.mode, packagePath: input.packagePath, exists })
    if (refusal) return yield* Effect.fail(refusal)

    const stagingRoot = installStagingRoot(input.rootPath)
    yield* fs.makeDirectory(stagingRoot, { recursive: true })
    const stagingPath = installStagingPath({
      stagingRoot,
      extensionId: input.extensionId,
      label: input.mode,
    })
    const backupPath = installStagingPath({
      stagingRoot,
      extensionId: input.extensionId,
      label: EXTENSION_INSTALL_BACKUP_SUFFIX,
    })

    const replace = Effect.gen(function* () {
      yield* input.fill(stagingPath)
      if (!exists) {
        yield* fs.rename(stagingPath, input.packagePath)
        return
      }

      yield* fs.rename(input.packagePath, backupPath)
      yield* Effect.gen(function* () {
        yield* fs.rename(stagingPath, input.packagePath)
        yield* fs.remove(backupPath, { recursive: true, force: true })
      }).pipe(
        Effect.catch((error) =>
          Effect.andThen(
            restoreBackup({ packagePath: input.packagePath, backupPath }),
            Effect.fail(error),
          ),
        ),
      )
    })
    yield* replace.pipe(
      Effect.ensuring(Effect.ignore(fs.remove(stagingPath, { recursive: true, force: true }))),
    )
  })
}

export async function writeFilesystemExtensionPackage(input: FilesystemWriteExtensionPackageInput) {
  const paths = extensionPackagePath(input)
  const files = normalizePackageFiles(input.files)
  validatePackageManifestIdentity({ extensionId: input.extensionId, files })
  await runPlatformEffect(
    replaceExtensionPackageDirectory({
      mode: input.mode,
      extensionId: input.extensionId,
      rootPath: paths.rootPath,
      packagePath: paths.packagePath,
      fill: (stagingPath) => writePackageFiles(stagingPath, files),
    }),
  )

  return {
    packagePath: paths.packagePath,
    manifestPath: paths.manifestPath,
    mode: input.mode,
  }
}

export async function removeFilesystemExtensionPackage(
  input: FilesystemRemoveExtensionPackageInput,
) {
  const paths = extensionPackagePath(input)
  const removed = await removeInstalledExtensionPackage({
    rootPath: paths.rootPath,
    packagePath: paths.packagePath,
    extensionId: input.extensionId,
  })
  return {
    packagePath: removed.packagePath,
    removed: removed.removal !== 'missing',
  } satisfies RemoveExtensionPackageResult
}
