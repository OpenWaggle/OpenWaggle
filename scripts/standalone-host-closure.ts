/**
 * The `app/node_modules` closure of the standalone Linux Session Host tarball (ADR 0095): the
 * Host and CLI bundles' externals (`scripts/vite/main-externals.ts`) and the packages they
 * resolve at run time (`scripts/packaged-runtime-packages.ts`), with everything those need. It
 * fails closed: a root or a required dependency that is not installed stops the build, because a
 * tarball without it would fail only when a server first reaches that code path.
 */
import path from 'node:path'
import {
  ELECTRON_PACKAGE,
  type PackageManifest,
  readManifest,
  resolvePackageDirectory,
  RUNTIME_RESOLVED_PACKAGES,
  UNLOADED_PACKAGES,
} from './packaged-runtime-packages'
import type { StandaloneHostArch } from './standalone-host-node'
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

/**
 * Roots the bundles load only if present: `ws` tries `bufferutil` and `utf-8-validate` in a
 * `try`, and the app installs neither. Every other root is required.
 */
export const OPTIONAL_HOST_ROOTS: ReadonlySet<string> = new Set(['bufferutil', 'utf-8-validate'])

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
  /** An optional dependency or optional root: absent means not needed, not a broken install. */
  readonly optional: boolean
}

/**
 * What a package needs at run time, and whether it may be absent: an `optionalDependencies`
 * entry may be, a dependency or a required peer may not. Optional peers never ship.
 */
export function hostDependencyEdges(manifest: PackageManifest) {
  const optional = new Set(Object.keys(manifest.optionalDependencies ?? {}))
  const required = [
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.peerDependencies ?? {}).filter(
      (name) => manifest.peerDependenciesMeta?.[name]?.optional !== true,
    ),
  ].filter((name) => !optional.has(name))
  return [
    ...[...new Set(required)].map((name) => ({ name, optional: false })),
    ...[...optional].map((name) => ({ name, optional: true })),
  ]
}

function unresolvedPackageError(current: PendingPackage) {
  const neededBy =
    current.parentRelativePath === null
      ? 'the Host bundles load it'
      : `${current.parentRelativePath} requires it`
  return new Error(
    `Standalone Host package ${current.name} is not installed (${neededBy}; looked up from ${current.fromDirectory}). Run bun install, or list it as optional if the Host loads it in a try.`,
  )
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
 * `UNLOADED_PACKAGES`, and foreign-platform optional dependencies. Throws for a required package
 * that is not installed.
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
    optional: OPTIONAL_HOST_ROOTS.has(name),
  }))

  let queueIndex = 0
  while (queueIndex < queue.length) {
    const current = queue[queueIndex]
    queueIndex += 1
    if (current === undefined) continue
    if (UNLOADED_PACKAGES.has(current.name)) continue
    if (isForeignPlatformPackage(current.name, options.targetArch)) continue

    const resolvedDirectory = resolvePackageDirectory(current.name, current.fromDirectory)
    if (resolvedDirectory === undefined) {
      if (current.optional) continue
      throw unresolvedPackageError(current)
    }

    const placementPath = placePackage(current, resolvedDirectory, hoisted, nested, placed)
    if (placementPath === null || placed.has(placementPath)) continue
    placed.add(placementPath)

    const manifest = readManifest(resolvedDirectory)
    for (const dependency of hostDependencyEdges(manifest)) {
      queue.push({
        name: dependency.name,
        fromDirectory: resolvedDirectory,
        parentRelativePath: placementPath,
        optional: dependency.optional,
      })
    }
  }

  return { hoisted, nested } satisfies StandaloneHostPackagePlan
}

/** The roots every install must resolve from `app/`; the tarball smoke resolves each one. */
export function standaloneHostRequiredRoots(externals?: readonly string[]) {
  return standaloneHostExternalRoots(externals).filter((name) => !OPTIONAL_HOST_ROOTS.has(name))
}
