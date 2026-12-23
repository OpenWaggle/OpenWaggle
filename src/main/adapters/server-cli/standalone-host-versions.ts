import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { CliError } from '../../cli-error'
import { compareReleaseVersions, isReleaseVersion } from '../../release-versions'
import { standaloneHostRootName } from './standalone-host-names'
import { checkTarballEntries } from './standalone-tarball-entries'
import { PRIVATE_DIRECTORY_MODE, syncToDisk } from './standalone-update-platform'
import type { ServerSystem } from './systemd-service'

/*
 * The versioned install folders of the standalone Host (ADR 0095):
 * `~/.local/lib/openwaggle/host/<version>` beside each other, and a `current` symlink naming the
 * one the `openwaggle` command and the boot service run. An update extracts the new version
 * beside the current one, moves `current` to it, and moves it back if the new version does not
 * start.
 */

export const CURRENT_LINK_NAME = 'current'
/** The current version and the one before it, which a failed update rolls back to. */
export const KEPT_HOST_VERSIONS = 2
const EXECUTABLE_BITS = 0o111
const MS_PER_SECOND = 1_000
const SECONDS_PER_MINUTE = 60
const EXTRACT_TIMEOUT_MS = 10 * SECONDS_PER_MINUTE * MS_PER_SECOND
/** The files `install.sh --server` and `openwaggle update` require of an extracted release. */
export const HOST_LAYOUT_FILES = {
  launcher: 'bin/openwaggle',
  node: 'node/bin/node',
  metadata: 'app/standalone.json',
  packageJson: 'app/package.json',
  commandEntry: 'app/out/main/cli-boot.js',
} as const

function stringField(value: unknown, key: string) {
  if (typeof value !== 'object' || value === null) return undefined
  const field: unknown = Reflect.get(value, key)
  return typeof field === 'string' ? field : undefined
}

function parseJson(text: string) {
  try {
    const value: unknown = JSON.parse(text)
    return value
  } catch {
    return undefined
  }
}

function readJsonFile(file: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const text = yield* fs.readFileString(file).pipe(Effect.orElseSucceed(() => undefined))
    return text === undefined ? undefined : parseJson(text)
  })
}

/** The version and architecture a Host folder's `app/standalone.json` names. */
function readHostMetadata(versionDirectory: string) {
  return Effect.gen(function* () {
    const path = yield* Path.Path
    const metadata = yield* readJsonFile(path.join(versionDirectory, HOST_LAYOUT_FILES.metadata))
    return { version: stringField(metadata, 'version'), arch: stringField(metadata, 'arch') }
  })
}

/**
 * The folder `current` names and the version installed there, or null when `current` is missing or
 * points outside the Host root. `install.sh` writes a relative link, the folder's own name.
 */
export function readCurrentHostVersion(hostRoot: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const target = yield* fs
      .readLink(path.join(hostRoot, CURRENT_LINK_NAME))
      .pipe(Effect.orElseSucceed(() => undefined))
    if (target === undefined) return null
    const directory = path.resolve(hostRoot, target)
    if (path.dirname(directory) !== path.resolve(hostRoot)) return null
    const { version, arch } = yield* readHostMetadata(directory)
    if (version === undefined) return null
    return {
      name: path.basename(directory),
      version,
      ...(arch === undefined ? {} : { arch }),
    }
  })
}

/** The version folder a launcher (`<hostRoot>/<version>/bin/openwaggle`) belongs to, if any. */
export function versionFolderOf(hostRoot: string, launcher: string | undefined) {
  return Effect.gen(function* () {
    const path = yield* Path.Path
    if (launcher === undefined) return undefined
    const folder = path.dirname(path.dirname(launcher))
    return path.dirname(folder) === path.resolve(hostRoot) ? path.basename(folder) : undefined
  })
}

function isExecutableFile(file: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const info = yield* fs.stat(file).pipe(Effect.orElseSucceed(() => undefined))
    return info?.type === 'File' && (info.mode & EXECUTABLE_BITS) !== 0
  })
}

function layoutFailure(root: string, detail: string) {
  return new CliError(
    'internal',
    `The release does not hold a valid standalone Session Host at ${root}: ${detail}. Nothing was installed.`,
  )
}

/**
 * Refuses an extracted release that is not a standalone Host of this version and architecture:
 * its launcher, its Node, the command entry, and the version both `package.json` and
 * `standalone.json` give.
 */
export function checkHostLayout(root: string, version: string, arch: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    for (const executable of [HOST_LAYOUT_FILES.launcher, HOST_LAYOUT_FILES.node]) {
      if (!(yield* isExecutableFile(path.join(root, executable)))) {
        return yield* Effect.fail(layoutFailure(root, `${executable} is not an executable file`))
      }
    }
    const entry = yield* fs
      .stat(path.join(root, HOST_LAYOUT_FILES.commandEntry))
      .pipe(Effect.orElseSucceed(() => undefined))
    if (entry?.type !== 'File') {
      return yield* Effect.fail(layoutFailure(root, `${HOST_LAYOUT_FILES.commandEntry} is missing`))
    }
    const metadata = yield* readJsonFile(path.join(root, HOST_LAYOUT_FILES.metadata))
    const packageJson = yield* readJsonFile(path.join(root, HOST_LAYOUT_FILES.packageJson))
    if (stringField(metadata, 'kind') !== 'standalone-host') {
      return yield* Effect.fail(
        layoutFailure(root, `${HOST_LAYOUT_FILES.metadata} is not a standalone Host's`),
      )
    }
    for (const [file, value] of [
      [HOST_LAYOUT_FILES.metadata, stringField(metadata, 'version')],
      [HOST_LAYOUT_FILES.packageJson, stringField(packageJson, 'version')],
    ] as const) {
      if (value !== version) {
        return yield* Effect.fail(
          layoutFailure(root, `${file} names version ${value ?? 'none'}, not ${version}`),
        )
      }
    }
    const builtFor = stringField(metadata, 'arch')
    if (builtFor !== arch) {
      return yield* Effect.fail(
        layoutFailure(root, `it is built for ${builtFor ?? 'no architecture'}, not ${arch}`),
      )
    }
  })
}

/**
 * Extracts a verified tarball into a private staging folder inside the Host root, checks its
 * layout, and renames it to `<hostRoot>/<version>` in one step, so a version folder is either
 * complete or absent. A leftover folder of that version, such as one an earlier update rolled
 * back from, is replaced; the caller never stages the version `current` names.
 */
export function stageHostVersion(input: {
  readonly system: ServerSystem
  readonly hostRoot: string
  readonly tarballPath: string
  readonly version: string
  readonly arch: string
}) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    // The version names the folder this replaces, so it must be a version and never a path.
    if (!isReleaseVersion(input.version)) {
      return yield* Effect.fail(
        new CliError('internal', `${JSON.stringify(input.version)} is not a release version.`),
      )
    }
    yield* fs.makeDirectory(input.hostRoot, { recursive: true })
    const staging = yield* fs.makeTempDirectory({ directory: input.hostRoot, prefix: '.update-' })
    const rootName = standaloneHostRootName(input.version, input.arch)
    return yield* Effect.gen(function* () {
      yield* fs.chmod(staging, PRIVATE_DIRECTORY_MODE)
      yield* checkTarballEntries(input.system, {
        tarballPath: input.tarballPath,
        tarballName: path.basename(input.tarballPath),
        root: rootName,
      })
      const extracted = yield* input.system.exec(
        'tar',
        ['-xzf', input.tarballPath, '-C', staging, '--no-same-owner', '--no-same-permissions'],
        { timeoutMs: EXTRACT_TIMEOUT_MS },
      )
      if (extracted.exitCode !== 0) {
        return yield* Effect.fail(
          new CliError(
            'internal',
            `Could not extract ${path.basename(input.tarballPath)}: ${extracted.stderr.trim() || `tar exited with ${extracted.exitCode}`}. Nothing was installed.`,
          ),
        )
      }
      const root = path.join(staging, rootName)
      yield* checkHostLayout(root, input.version, input.arch)
      const destination = path.join(input.hostRoot, input.version)
      yield* fs.remove(destination, { recursive: true, force: true })
      yield* fs.rename(root, destination)
      return destination
    }).pipe(
      Effect.ensuring(fs.remove(staging, { recursive: true, force: true }).pipe(Effect.ignore)),
    )
  })
}

/**
 * Points `current` at a version folder by name, atomically: a new symlink beside it, renamed over
 * the old one, so `current` always names a complete version.
 */
export function pointCurrentAt(hostRoot: string, name: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const temporary = path.join(hostRoot, `.${CURRENT_LINK_NAME}.${globalThis.crypto.randomUUID()}`)
    yield* fs.symlink(name, temporary)
    yield* fs
      .rename(temporary, path.join(hostRoot, CURRENT_LINK_NAME))
      .pipe(Effect.tapError(() => fs.remove(temporary, { force: true }).pipe(Effect.ignore)))
    yield* syncToDisk(hostRoot)
  })
}

/**
 * Removes version folders beyond `KEPT_HOST_VERSIONS`. The kept folders (the current version, the
 * one an update came from, and the one this command runs from) always stay; the newest of the
 * others fill what the count leaves. Only folders named as release versions are touched.
 */
export function pruneHostVersions(hostRoot: string, kept: readonly string[]) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    // What `current` names now, read again: it is never pruned, whoever moved it.
    const current = yield* fs
      .readLink(path.join(hostRoot, CURRENT_LINK_NAME))
      .pipe(Effect.orElseSucceed(() => undefined))
    const names = yield* fs.readDirectory(hostRoot)
    const keptNames = new Set([...kept, ...(current ? [path.basename(current)] : [])])
    const others = names
      .filter((name) => !keptNames.has(name) && compareReleaseVersions(name, name) === 0)
      .sort((left, right) => compareReleaseVersions(right, left) ?? 0)
    const room = Math.max(0, KEPT_HOST_VERSIONS - keptNames.size)
    const removed = others.slice(room)
    for (const name of removed) {
      yield* fs.remove(path.join(hostRoot, name), { recursive: true, force: true })
    }
    return removed
  })
}

/**
 * What an interrupted install or update leaves in the Host root: `openwaggle update`'s `.update-*`
 * staging folders and `.current.*` and `.pending-update.json.*` temporary files, and
 * `install.sh`'s `.extract.*` folders. Only one update runs at a time, so none is in use when the
 * next one starts.
 */
const LEFTOVER_PREFIXES = [
  '.update-',
  '.extract.',
  `.${CURRENT_LINK_NAME}.`,
  '.pending-update.json.',
]

/** Removes the leftovers of interrupted installs and updates, returning their names. */
export function sweepInterruptedLeftovers(hostRoot: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const names = yield* fs.readDirectory(hostRoot).pipe(Effect.orElseSucceed(() => []))
    const leftovers = names.filter((name) =>
      LEFTOVER_PREFIXES.some((prefix) => name.startsWith(prefix)),
    )
    for (const name of leftovers) {
      yield* fs
        .remove(path.join(hostRoot, name), { recursive: true, force: true })
        .pipe(Effect.ignore)
    }
    return leftovers
  })
}
