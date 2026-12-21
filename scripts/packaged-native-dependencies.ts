/**
 * Finds native optional dependencies a packaged app needs for its own platform and architecture
 * but does not ship. Packages such as sharp, @napi-rs/keyring and @mariozechner/clipboard load a
 * per-platform package (`@img/sharp-darwin-x64`) declared in `optionalDependencies`; when the build
 * host only installed the other architecture, the app packs without it and the feature breaks at
 * runtime. Every package.json in `app.asar`, the app's own included, is read.
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { Schema } from '@shared/schema'
import { objectFields, unknownField } from './support/object-fields'

type PackagedPlatform = 'darwin' | 'linux' | 'win32'

export interface PackagedManifestTree {
  readonly files: ReadonlyMap<string, unknown>
  readonly readFile: (file: string) => Promise<Buffer>
}

const PACKAGE_JSON =
  /^(?:\/node_modules\/(?:.+\/node_modules\/)?((?:@[^/]+\/)?[^/]+))?\/package\.json$/u
const PLATFORM_PACKAGE =
  /-(?<platform>darwin|linux|win32)-(?<arch>x64|arm64|ia32|arm|ppc64|s390x|riscv64|loong64)(?:-(?<toolchain>[a-z0-9]+))?$/u
/** Toolchain suffixes that load on the supported targets; musl builds never do (glibc floor). */
const COMPATIBLE_SUFFIXES = new Set(['gnu', 'msvc'])

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const optionalDependenciesSchema = Schema.Struct({ optionalDependencies: unknownField })

export function isNativePackageFor(name: string, platform: PackagedPlatform, architecture: string) {
  const { platform: packagePlatform, arch, toolchain } = PLATFORM_PACKAGE.exec(name)?.groups ?? {}
  if (packagePlatform !== platform || arch !== architecture) return false
  return toolchain === undefined || COMPATIBLE_SUFFIXES.has(toolchain)
}

export async function directoryManifestTree(rootDirectory: string) {
  const entries = await fs.readdir(rootDirectory, { recursive: true, withFileTypes: true })
  const files = new Map<string, string>()
  for (const entry of entries) {
    if (!entry.isFile() || entry.name !== 'package.json') continue
    const absolutePath = path.join(entry.parentPath, entry.name)
    const relativePosix = `/${path.relative(rootDirectory, absolutePath).split(path.sep).join('/')}`
    files.set(relativePosix, absolutePath)
  }
  const tree: PackagedManifestTree = {
    files,
    readFile: async (file) => {
      const target = files.get(file)
      if (target === undefined) throw new Error(`${file} does not exist under ${rootDirectory}.`)
      return fs.readFile(target)
    },
  }
  return tree
}

export async function missingNativeDependencies(
  archive: PackagedManifestTree,
  platform: PackagedPlatform,
  architecture: string,
) {
  const manifests = [...archive.files.keys()].flatMap((file) => {
    const match = PACKAGE_JSON.exec(file)
    return match === null ? [] : [{ file, name: match[1] ?? 'the app' }]
  })
  const shipped = new Set(manifests.map((manifest) => manifest.name))
  const missing = new Map<string, string>()
  for (const manifest of manifests) {
    const parsed: unknown = JSON.parse((await archive.readFile(manifest.file)).toString('utf8'))
    const declared = objectFields(optionalDependenciesSchema, parsed)?.optionalDependencies
    const optional = isRecord(declared) ? declared : {}
    for (const dependency of Object.keys(optional)) {
      if (!isNativePackageFor(dependency, platform, architecture) || shipped.has(dependency)) {
        continue
      }
      if (!missing.has(dependency)) missing.set(dependency, manifest.name)
    }
  }
  return [...missing].map(
    ([dependency, owner]) =>
      `${dependency}, which ${owner} needs on ${platform}-${architecture}, is not in the app`,
  )
}
