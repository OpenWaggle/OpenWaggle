/**
 * Dependency closure, metadata, and POSIX launcher definitions for the standalone Linux Session
 * Host tarball (ADR 0095). Derives externals from `scripts/vite/main-externals.ts` and
 * `scripts/packaged-runtime-packages.ts` so the Host tarball stays aligned with the real build.
 */
import path from 'node:path'
import { HOST_NODE_EXPOSE_GC_OPTION } from '../src/main/application-cli-arguments'
import { CLI_BOOT_FILE_NAME } from '../src/main/host-main-file'
import {
  ELECTRON_PACKAGE,
  readManifest,
  resolvePackageDirectory,
  RUNTIME_RESOLVED_PACKAGES,
  runtimeDependencyNames,
  UNLOADED_PACKAGES,
} from './packaged-runtime-packages'
import { STANDALONE_HOST_NODE_VERSION, type StandaloneHostArch } from './standalone-host-node'
import { isForeignPlatformPackage } from './standalone-host-trim'
import { mainExternalPackages } from './vite/main-externals'

/**
 * Main externals that belong only to the Electron desktop shell and are never loaded by the
 * standalone Linux Session Host or CLI:
 * - `electron`: Electron runtime module.
 * - `electron-updater`: desktop app updater (src/main/adapters/electron/electron-update-engine.ts).
 * - `@napi-rs/keyring`: desktop Browser preview Chromium cookie import.
 * - `ms`: hoisted only for `electron-updater`'s `debug` inside `app.asar` (still included if any
 *   Host package depends on it transitively).
 */
const DESKTOP_ONLY_MAIN_EXTERNALS: ReadonlySet<string> = new Set([
  ELECTRON_PACKAGE,
  'electron-updater',
  '@napi-rs/keyring',
  'ms',
])

/** Resources copied beside `app/`, where the Host reads `dirname(appRoot)/<resource>`. */
export const STANDALONE_HOST_RESOURCES = [
  { from: 'build/openwaggle-docs', to: 'openwaggle-docs' },
  { from: 'THIRD_PARTY_NOTICES.md', to: 'THIRD_PARTY_NOTICES.md' },
] as const

export function standaloneHostRootName(version: string, arch: StandaloneHostArch) {
  return `openwaggle-host-${version}-linux-${arch}`
}

export function standaloneHostTarballFileName(version: string, arch: StandaloneHostArch) {
  return `${standaloneHostRootName(version, arch)}.tar.gz`
}

function standaloneHostSupportTier(arch: StandaloneHostArch) {
  return arch === 'x64' ? ('supported' as const) : ('preview' as const)
}

/** Root packages whose runtime dependency closure ships in `app/node_modules`. */
export function standaloneHostExternalRoots(
  externals: readonly string[] = [...mainExternalPackages()],
) {
  return [
    ...new Set([
      ...externals.filter((name) => !DESKTOP_ONLY_MAIN_EXTERNALS.has(name)),
      ...RUNTIME_RESOLVED_PACKAGES,
    ]),
  ].sort((left, right) => left.localeCompare(right))
}

export interface NestedHostPackagePlacement {
  /** Destination path relative to `app/node_modules`, e.g. `node-pty/node_modules/node-addon-api`. */
  readonly relativePath: string
  readonly name: string
  readonly sourceDirectory: string
}

export interface StandaloneHostPackagePlan {
  /** Hoisted top-level packages in `app/node_modules/<name>`. */
  readonly hoisted: ReadonlyMap<string, string>
  /** Secondary versions placed under their parent package's `node_modules/`. */
  readonly nested: readonly NestedHostPackagePlacement[]
}

interface PendingPackage {
  readonly name: string
  readonly fromDirectory: string
  readonly parentRelativePath: string | null
}

function placePackage(
  current: PendingPackage,
  resolvedDirectory: string,
  hoisted: Map<string, string>,
  nested: NestedHostPackagePlacement[],
  placed: Set<string>,
) {
  const existingHoisted = hoisted.get(current.name)
  if (existingHoisted === undefined) {
    hoisted.set(current.name, resolvedDirectory)
    return current.name
  }
  if (existingHoisted === resolvedDirectory || current.parentRelativePath === null) {
    return null
  }
  const placementPath = path.posix.join(current.parentRelativePath, 'node_modules', current.name)
  if (!placed.has(placementPath)) {
    nested.push({
      relativePath: placementPath,
      name: current.name,
      sourceDirectory: resolvedDirectory,
    })
  }
  return placementPath
}

/**
 * Computes the self-contained `app/node_modules` placement plan for the standalone Linux Host:
 * every root package and its transitive dependencies, hoisted when unique and nested under the
 * parent when two packages resolve different versions, excluding desktop-only packages,
 * `UNLOADED_PACKAGES`, and foreign-platform optional dependencies.
 */
export function resolveStandaloneHostPackagePlan(options: {
  readonly projectRoot: string
  readonly targetArch: StandaloneHostArch
  readonly externals?: readonly string[]
}) {
  const roots = standaloneHostExternalRoots(options.externals)
  const hoisted = new Map<string, string>()
  const nested: NestedHostPackagePlacement[] = []
  const placed = new Set<string>()
  const queue: PendingPackage[] = roots.map((name) => ({
    name,
    fromDirectory: options.projectRoot,
    parentRelativePath: null,
  }))

  let queueIndex = 0
  while (queueIndex < queue.length) {
    const current = queue[queueIndex]
    queueIndex += 1
    if (current === undefined) continue
    if (UNLOADED_PACKAGES.has(current.name)) continue
    if (isForeignPlatformPackage(current.name, options.targetArch)) continue

    const resolvedDirectory = resolvePackageDirectory(current.name, current.fromDirectory)
    if (resolvedDirectory === undefined) continue

    const placementPath = placePackage(current, resolvedDirectory, hoisted, nested, placed)
    if (placementPath === null || placed.has(placementPath)) continue
    placed.add(placementPath)

    const manifest = readManifest(resolvedDirectory)
    for (const dependency of runtimeDependencyNames(manifest)) {
      queue.push({
        name: dependency,
        fromDirectory: resolvedDirectory,
        parentRelativePath: placementPath,
      })
    }
  }

  return { hoisted, nested } satisfies StandaloneHostPackagePlan
}

export function standaloneHostPackageJson(version: string) {
  return {
    name: 'openwaggle',
    version,
    description: 'OpenWaggle standalone Session Host',
    license: 'GPL-3.0-only',
    private: true,
  }
}

export function standaloneHostMetadataJson(version: string, arch: StandaloneHostArch) {
  return {
    kind: 'standalone-host',
    version,
    platform: 'linux',
    arch,
    nodeVersion: STANDALONE_HOST_NODE_VERSION,
    supportTier: standaloneHostSupportTier(arch),
  }
}

/**
 * Generates the POSIX `#!/bin/sh` launcher installed at `bin/openwaggle`.
 * Resolves symlinks portably (for `~/.local/bin/openwaggle -> .../current/bin/openwaggle`) and
 * `exec`s the bundled Node with `--expose-gc` so `host run` receives signals directly and can
 * reclaim heap while idle.
 */
export function standaloneHostLauncherScript() {
  return [
    '#!/bin/sh',
    'set -eu',
    '',
    'SELF=$0',
    'case "$SELF" in',
    '  */*) ;;',
    '  *)',
    '    FOUND=$(command -v -- "$SELF" 2>/dev/null || true)',
    '    if [ -n "$FOUND" ]; then',
    '      SELF=$FOUND',
    '    fi',
    '    ;;',
    'esac',
    '',
    'while [ -L "$SELF" ]; do',
    '  case "$SELF" in',
    '    */*) DIR=${SELF%/*}; [ -z "$DIR" ] && DIR=/ ;;',
    '    *) DIR=. ;;',
    '  esac',
    '  DIR=$(CDPATH=\'\' cd -- "$DIR" && pwd)',
    '  TARGET=$(readlink "$SELF")',
    '  case "$TARGET" in',
    '    /*) SELF=$TARGET ;;',
    '    *) SELF="$DIR/$TARGET" ;;',
    '  esac',
    'done',
    '',
    'case "$SELF" in',
    '  */*) BIN_DIR=${SELF%/*}; [ -z "$BIN_DIR" ] && BIN_DIR=/ ;;',
    '  *) BIN_DIR=. ;;',
    'esac',
    'BIN_DIR=$(CDPATH=\'\' cd -- "$BIN_DIR" && pwd -P)',
    'ROOT_DIR=$(CDPATH=\'\' cd -- "$BIN_DIR/.." && pwd -P)',
    '',
    `exec "$ROOT_DIR/node/bin/node" ${HOST_NODE_EXPOSE_GC_OPTION} "$ROOT_DIR/app/out/main/${CLI_BOOT_FILE_NAME}" "$@"`,
    '',
  ].join('\n')
}
