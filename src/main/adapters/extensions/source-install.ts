import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import { parseJsonUnknown } from '@shared/schema'
import { packageJsonRepositoryUrl } from '../../domain/extension-install/repository-url'
import type { StagedExtensionPackage } from '../../ports/extension-install-repository'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import { fileSizeBytes, isPlatformFailure } from '../../platform/platform-file-errors'
import { extractZipArchiveSafely } from '../archive/safe-zip-extraction'
import { fileTextIfPresent } from '../platform-file-access'
import { loadExtensionManifest } from './manifest-loader'
import { replaceExtensionPackageDirectory } from './package-install'

/**
 * The file work of installing an extension from npm, git, a zip or a folder (issue #671): finding
 * and checking the package's manifest, unpacking a zip, and copying a package into
 * `<root>/<id>` through the staged replacement `package-install.ts` uses for written packages.
 */

/** A zip larger than the largest the archive checks would unpack is refused before it is read. */
const MAX_ZIP_FILE_BYTES = 256 * 1_024 * 1_024
const GIT_DIRECTORY = '.git'
const PACKAGE_JSON = 'package.json'
const NODE_MODULES = 'node_modules'
/** npm's own files in `node_modules`, which describe the staging install, not the extension. */
const NPM_INSTALL_FILES = new Set(['.bin', '.package-lock.json'])
/** Folders an archiver adds that are not the package (`__MACOSX` from macOS Finder). */
const ARCHIVE_NOISE = new Set(['__MACOSX'])

function manifestPathIn(directory: string) {
  return platformPath().join(directory, OPENWAGGLE_EXTENSION.MANIFEST_FILE)
}

function exists(filePath: string) {
  return FileSystem.FileSystem.use((fs) => fs.exists(filePath))
}

/** The one folder at the top of an unpacked archive, ignoring archiver noise, or null. */
function onlyTopLevelFolder(directory: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const names = (yield* fs.readDirectory(directory)).filter(
      (name) => !ARCHIVE_NOISE.has(name) && !name.startsWith('.'),
    )
    const [only] = names
    if (names.length !== 1 || only === undefined) return null
    const candidate = platformPath().join(directory, only)
    const info = yield* fs.stat(candidate)
    return info.type === 'Directory' ? candidate : null
  })
}

function findPackageRoot(input: {
  readonly directory: string
  readonly allowOneTopLevelFolder: boolean
}) {
  return Effect.gen(function* () {
    if (yield* exists(manifestPathIn(input.directory))) return input.directory
    if (!input.allowOneTopLevelFolder) return null
    const nested = yield* onlyTopLevelFolder(input.directory)
    if (nested !== null && (yield* exists(manifestPathIn(nested)))) return nested
    return null
  })
}

/** package.json's `repository` as a browsable address; null without one or with a broken file. */
async function packageJsonRepository(packageRoot: string) {
  const text = await runPlatformEffect(
    fileTextIfPresent(platformPath().join(packageRoot, PACKAGE_JSON)),
  ).catch(() => undefined)
  if (text === undefined) return null
  try {
    return packageJsonRepositoryUrl(parseJsonUnknown(text))
  } catch {
    return null
  }
}

export async function readStagedExtensionPackage(input: {
  readonly directory: string
  readonly label: string
  readonly allowOneTopLevelFolder: boolean
}) {
  const packageRoot = await runPlatformEffect(findPackageRoot(input))
  if (packageRoot === null) {
    const where = input.allowOneTopLevelFolder ? ' at its top or in its one top-level folder' : ''
    throw new Error(
      `${input.label} is not an OpenWaggle extension: it has no ${OPENWAGGLE_EXTENSION.MANIFEST_FILE}${where}.`,
    )
  }
  const loaded = await loadExtensionManifest(manifestPathIn(packageRoot))
  if (!loaded.manifest) {
    const reasons = loaded.diagnostics.map((diagnostic) => diagnostic.message).join('; ')
    throw new Error(
      `${input.label} has an invalid ${OPENWAGGLE_EXTENSION.MANIFEST_FILE}: ${reasons}`,
    )
  }
  const result: StagedExtensionPackage = {
    packageRoot,
    id: loaded.manifest.id,
    name: loaded.manifest.name,
    version: loaded.manifest.version,
    repository: await packageJsonRepository(packageRoot),
  }
  return result
}

export async function resolveLocalExtensionSource(input: {
  readonly path: string
  readonly workingDirectory?: string
  readonly expect: 'file' | 'directory'
}) {
  const path = platformPath()
  if (!path.isAbsolute(input.path) && input.workingDirectory === undefined) {
    throw new Error(`Give the full path of ${input.path}.`)
  }
  const resolved =
    input.workingDirectory === undefined
      ? path.resolve(input.path)
      : path.resolve(input.workingDirectory, input.path)
  const info = await runPlatformEffect(FileSystem.FileSystem.use((fs) => fs.stat(resolved))).catch(
    (error: unknown) => {
      if (isPlatformFailure(error, 'NotFound')) return null
      throw error
    },
  )
  const kind = input.expect === 'file' ? 'File' : 'Directory'
  if (info === null || info.type !== kind) {
    throw new Error(
      input.expect === 'file'
        ? `There is no zip file at ${resolved}.`
        : `There is no folder at ${resolved}.`,
    )
  }
  if (input.expect === 'file' && fileSizeBytes(info) > MAX_ZIP_FILE_BYTES) {
    throw new Error(`${resolved} is larger than the 256 MiB an extension archive may be.`)
  }
  return resolved
}

export async function unpackExtensionZip(input: {
  readonly zipPath: string
  readonly destination: string
}) {
  const archive = await runPlatformEffect(
    FileSystem.FileSystem.use((fs) => fs.readFile(input.zipPath)),
  )
  await extractZipArchiveSafely({
    archive: Buffer.from(archive),
    destination: input.destination,
    label: 'Extension archive',
  })
}

/** The entries of `directory`, or none when it is not there. */
function entriesOf(directory: string) {
  return FileSystem.FileSystem.use((fs) => fs.readDirectory(directory)).pipe(
    Effect.catchIf(
      (error) => isPlatformFailure(error, 'NotFound'),
      () => Effect.succeed([]),
    ),
  )
}

/**
 * The dependencies npm hoisted beside the package, as paths relative to `hoistedRoot` such as
 * `left-pad` and `@scope/name`, without the package itself.
 */
function hoistedDependencies(hoistedRoot: string, packageRoot: string) {
  return Effect.gen(function* () {
    const path = platformPath()
    const ownPath = path.relative(hoistedRoot, packageRoot)
    const dependencies: string[] = []
    for (const name of yield* entriesOf(hoistedRoot)) {
      if (NPM_INSTALL_FILES.has(name)) continue
      if (!name.startsWith('@')) {
        if (name !== ownPath) dependencies.push(name)
        continue
      }
      for (const scoped of yield* entriesOf(path.join(hoistedRoot, name))) {
        const relative = path.join(name, scoped)
        if (relative !== ownPath) dependencies.push(relative)
      }
    }
    return dependencies
  })
}

function copyPackageInto(input: {
  readonly stagingPath: string
  readonly packageRoot: string
  readonly hoistedDependenciesRoot: string | null
}) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = platformPath()
    yield* fs.makeDirectory(input.stagingPath, { recursive: true })
    for (const name of yield* fs.readDirectory(input.packageRoot)) {
      if (name === GIT_DIRECTORY) continue
      yield* fs.copy(path.join(input.packageRoot, name), path.join(input.stagingPath, name))
    }
    if (input.hoistedDependenciesRoot === null) return
    const modules = path.join(input.stagingPath, NODE_MODULES)
    for (const dependency of yield* hoistedDependencies(
      input.hoistedDependenciesRoot,
      input.packageRoot,
    )) {
      const target = path.join(modules, dependency)
      // A copy the package keeps in its own node_modules is the version it asked for.
      if (yield* exists(target)) continue
      yield* fs.makeDirectory(path.dirname(target), { recursive: true })
      yield* fs.copy(path.join(input.hoistedDependenciesRoot, dependency), target)
    }
  })
}

export async function placeExtensionPackage(input: {
  readonly rootPath: string
  readonly packagePath: string
  readonly extensionId: string
  readonly packageRoot: string
  readonly hoistedDependenciesRoot: string | null
}) {
  await runPlatformEffect(
    replaceExtensionPackageDirectory({
      mode: 'replace',
      extensionId: input.extensionId,
      rootPath: input.rootPath,
      packagePath: input.packagePath,
      fill: (stagingPath) =>
        copyPackageInto({
          stagingPath,
          packageRoot: input.packageRoot,
          hoistedDependenciesRoot: input.hoistedDependenciesRoot,
        }),
    }),
  )
  return { packagePath: input.packagePath }
}
