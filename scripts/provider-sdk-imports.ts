/**
 * What built ES modules import from one package, read from oxc's module record. The main bundle
 * resolves each provider SDK Pi imports (`openai`, `@google/genai`, `@anthropic-ai/sdk`, the AWS
 * SDK packages) to a stand-in that exports
 * only the names Pi imports (scripts/vite/main-lazy-modules.ts). A named import the stand-in
 * lacks fails the main build, but a namespace import, a re-export of all, a dynamic import or a
 * subpath gets past it: those are listed apart, so a test can refuse them. The test reads the
 * modules of the packages `bun.lock` says depend on the SDK (`lockedDependents`).
 */
import { isObjectValue } from '@shared/utils/object-shape'
import { parseSync } from 'vite'
import { BUN_LOCKFILE, parseJsoncText, splitPackageSpecifier } from './support/bun-workspace'

export interface BuiltModule {
  readonly file: string
  readonly source: string
}

function isPackageRequest(request: string, packageName: string) {
  return request === packageName || request.startsWith(`${packageName}/`)
}

/** The names `modules` import from `packageName` (`default` for a default import), sorted. */
export function packageImports(modules: readonly BuiltModule[], packageName: string) {
  const names = new Set<string>()
  const unlisted: string[] = []
  const nameOrUnlisted = (file: string, name: string | null, form: string) => {
    if (name === null) unlisted.push(`${file}: ${form} from ${packageName}`)
    else names.add(name)
  }
  for (const { file, source } of modules) {
    const { module } = parseSync(file, source, { sourceType: 'module' })
    for (const statement of module.staticImports) {
      const request = statement.moduleRequest.value
      if (!isPackageRequest(request, packageName)) continue
      if (request !== packageName) {
        unlisted.push(`${file}: import of ${request}`)
        continue
      }
      for (const { importName } of statement.entries) {
        nameOrUnlisted(
          file,
          importName.kind === 'Default' ? 'default' : importName.name,
          'import *',
        )
      }
    }
    for (const statement of module.staticExports) {
      for (const { moduleRequest, importName } of statement.entries) {
        if (moduleRequest === null || !isPackageRequest(moduleRequest.value, packageName)) continue
        if (moduleRequest.value !== packageName) {
          unlisted.push(`${file}: export from ${moduleRequest.value}`)
          continue
        }
        nameOrUnlisted(file, importName.kind === 'Name' ? importName.name : null, 'export *')
      }
    }
    for (const { moduleRequest } of module.dynamicImports) {
      const request = source
        .slice(moduleRequest.start, moduleRequest.end)
        .replace(/^["'`]|["'`]$/gu, '')
      if (isPackageRequest(request, packageName)) unlisted.push(`${file}: import() of ${request}`)
    }
  }
  return { names: [...names].toSorted(), unlisted }
}

const DEPENDENCY_FIELDS = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
] as const

function declaresDependency(manifest: unknown, packageName: string) {
  return (
    isObjectValue(manifest) &&
    DEPENDENCY_FIELDS.some((field) => {
      const dependencies: unknown = Reflect.get(manifest, field)
      return isObjectValue(dependencies) && packageName in dependencies
    })
  )
}

function entriesOf(lockfile: unknown, field: 'packages' | 'workspaces') {
  const entries: unknown = isObjectValue(lockfile) ? Reflect.get(lockfile, field) : undefined
  return isObjectValue(entries) ? Object.entries(entries) : []
}

/**
 * The packages and workspaces of a `bun.lock` that name `packageName` in a dependency field, by
 * name, sorted. Only they can import it: Bun installs a package with the dependencies it declares
 * and no others.
 */
export function lockedDependents(lockfileText: string, packageName: string) {
  const lockfile = parseJsoncText(lockfileText, BUN_LOCKFILE)
  const names = new Set<string>()
  // A package entry is `[resolution, registry, metadata, integrity]`.
  for (const [, entry] of entriesOf(lockfile, 'packages')) {
    if (!Array.isArray(entry) || typeof entry[0] !== 'string') continue
    if (entry.some((part) => declaresDependency(part, packageName))) {
      names.add(splitPackageSpecifier(entry[0]).name)
    }
  }
  for (const [directory, workspace] of entriesOf(lockfile, 'workspaces')) {
    if (!declaresDependency(workspace, packageName)) continue
    const name: unknown = Reflect.get(workspace, 'name')
    names.add(typeof name === 'string' ? name : directory)
  }
  return [...names].toSorted()
}
