import type { JsonObject, JsonValue } from '@shared/types/json'
import { piPackageSource, piSettingsFields } from './pi-settings-fields'
import { platformPath } from '../../platform/platform-services'

const OPENWAGGLE_CONFIG_DIR = '.openwaggle'
export const PI_CONFIG_DIR = '.pi'
export type ResourceKind = 'skills' | 'extensions' | 'prompts' | 'themes'
type ResourceRootSegments = Readonly<Record<ResourceKind, readonly string[]>>

export interface OpenWaggleExtensionPiResourceRoot {
  readonly packagePath: string
  readonly resourceRoot: string
}

export interface OpenWaggleResourcePrecedenceOptions {
  readonly enabledOpenWaggleExtensionPackagePaths?: readonly string[]
  readonly enabledOpenWaggleExtensionResourceRoots?: readonly OpenWaggleExtensionPiResourceRoot[]
}

const OPENWAGGLE_RESOURCE_ROOTS: ResourceRootSegments = {
  skills: ['..', OPENWAGGLE_CONFIG_DIR, 'skills'],
  extensions: ['..', OPENWAGGLE_CONFIG_DIR, 'extensions'],
  prompts: ['..', OPENWAGGLE_CONFIG_DIR, 'prompts'],
  themes: ['..', OPENWAGGLE_CONFIG_DIR, 'themes'],
}
const PI_RESOURCE_ROOTS: ResourceRootSegments = {
  skills: ['skills'],
  extensions: ['extensions'],
  prompts: ['prompts'],
  themes: ['themes'],
}
const AGENTS_RESOURCE_ROOTS: ResourceRootSegments = {
  skills: ['..', '.agents', 'skills'],
  extensions: ['..', '.agents', 'extensions'],
  prompts: ['..', '.agents', 'prompts'],
  themes: ['..', '.agents', 'themes'],
}

export function isStringArray(value: JsonValue | undefined) {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string')
}

function prependResourceRoots(
  projectPath: string,
  configured: JsonValue | undefined,
  roots: readonly string[],
) {
  const result: string[] = []
  const seen = new Set<string>()

  function addPath(candidate: string) {
    const resolved = resolveResourcePath(projectPath, candidate)
    if (seen.has(resolved)) {
      return
    }
    seen.add(resolved)
    result.push(candidate)
  }

  for (const root of roots) {
    addPath(root)
  }
  if (isStringArray(configured)) {
    for (const configuredPath of configured) {
      addPath(configuredPath)
    }
  }

  return result
}

function getPackageSource(value: JsonValue) {
  return piPackageSource(value)
}

function segmentsToPath(segments: readonly string[]) {
  return platformPath().join(...segments)
}

export function resolveResourcePath(projectPath: string, candidate: string) {
  const path = platformPath()
  return path.isAbsolute(candidate) ? candidate : path.join(projectPath, PI_CONFIG_DIR, candidate)
}

function isInsideProject(projectPath: string, packagePath: string) {
  const path = platformPath()
  const relativePath = path.relative(path.resolve(projectPath), path.resolve(packagePath))
  return (
    relativePath.length === 0 || (!relativePath.startsWith('..') && !path.isAbsolute(relativePath))
  )
}

function toPiExtensionPath(projectPath: string, packagePath: string) {
  const path = platformPath()
  const normalizedPackagePath = path.resolve(packagePath)
  return isInsideProject(projectPath, normalizedPackagePath)
    ? path.relative(path.join(projectPath, PI_CONFIG_DIR), normalizedPackagePath)
    : normalizedPackagePath
}

function normalizeExtensionResourceRoot(resourceRoot: string) {
  return resourceRoot.replaceAll('\\', '/').split('/')
}

function toPiExtensionResourceKindPath(
  projectPath: string,
  resourceRoot: OpenWaggleExtensionPiResourceRoot,
  kind: ResourceKind,
) {
  const rootSegments = normalizeExtensionResourceRoot(resourceRoot.resourceRoot)
  const resourceKindPath = platformPath().join(resourceRoot.packagePath, ...rootSegments, kind)
  return toPiExtensionPath(projectPath, resourceKindPath)
}

function resolvePackageSourcePath(projectPath: string, source: string) {
  return resolveResourcePath(projectPath, source)
}

export function packageSourceIdentity(projectPath: string, source: string) {
  return `local:${platformPath().resolve(resolvePackageSourcePath(projectPath, source))}`
}

export function packageEntryIdentity(projectPath: string, entry: JsonValue) {
  const source = getPackageSource(entry)
  return source === null ? null : packageSourceIdentity(projectPath, source)
}

export function getImplicitOpenWaggleExtensionPackageSources(
  projectPath: string,
  options: OpenWaggleResourcePrecedenceOptions,
) {
  return (options.enabledOpenWaggleExtensionPackagePaths ?? []).map((packagePath) =>
    toPiExtensionPath(projectPath, packagePath),
  )
}

function prependPackageSources(
  projectPath: string,
  configured: JsonValue | undefined,
  packageSources: readonly string[],
) {
  const result: JsonValue[] = []
  const seen = new Set<string>()

  function addPackage(entry: JsonValue) {
    const identity = packageEntryIdentity(projectPath, entry)
    if (identity !== null) {
      if (seen.has(identity)) {
        return
      }
      seen.add(identity)
    }
    result.push(entry)
  }

  for (const packageSource of packageSources) {
    addPackage(packageSource)
  }
  if (Array.isArray(configured)) {
    for (const configuredPackage of configured) {
      addPackage(configuredPackage)
    }
  }

  return result
}

function getImplicitExtensionPackageResourceRoots(
  projectPath: string,
  kind: ResourceKind,
  options: OpenWaggleResourcePrecedenceOptions,
) {
  return (options.enabledOpenWaggleExtensionResourceRoots ?? []).map((resourceRoot) =>
    toPiExtensionResourceKindPath(projectPath, resourceRoot, kind),
  )
}

export function getImplicitResourceRoots(
  projectPath: string,
  kind: ResourceKind,
  options: OpenWaggleResourcePrecedenceOptions,
) {
  if (kind === 'skills') {
    return [
      segmentsToPath(OPENWAGGLE_RESOURCE_ROOTS.skills),
      ...getImplicitExtensionPackageResourceRoots(projectPath, 'skills', options),
      segmentsToPath(PI_RESOURCE_ROOTS.skills),
      segmentsToPath(AGENTS_RESOURCE_ROOTS.skills),
    ]
  }
  if (kind === 'extensions') {
    return [
      segmentsToPath(OPENWAGGLE_RESOURCE_ROOTS.extensions),
      ...getImplicitExtensionPackageResourceRoots(projectPath, 'extensions', options),
      segmentsToPath(PI_RESOURCE_ROOTS.extensions),
      segmentsToPath(AGENTS_RESOURCE_ROOTS.extensions),
    ]
  }
  if (kind === 'prompts') {
    return [
      segmentsToPath(OPENWAGGLE_RESOURCE_ROOTS.prompts),
      ...getImplicitExtensionPackageResourceRoots(projectPath, 'prompts', options),
      segmentsToPath(PI_RESOURCE_ROOTS.prompts),
      segmentsToPath(AGENTS_RESOURCE_ROOTS.prompts),
    ]
  }
  return [
    segmentsToPath(OPENWAGGLE_RESOURCE_ROOTS.themes),
    ...getImplicitExtensionPackageResourceRoots(projectPath, 'themes', options),
    segmentsToPath(PI_RESOURCE_ROOTS.themes),
    segmentsToPath(AGENTS_RESOURCE_ROOTS.themes),
  ]
}

export function getImplicitExtensionResourceRoots(
  projectPath: string,
  options: OpenWaggleResourcePrecedenceOptions,
) {
  const openWaggleExtensionRoots =
    options.enabledOpenWaggleExtensionPackagePaths === undefined
      ? [segmentsToPath(OPENWAGGLE_RESOURCE_ROOTS.extensions)]
      : []

  return [
    ...openWaggleExtensionRoots,
    ...getImplicitExtensionPackageResourceRoots(projectPath, 'extensions', options),
    segmentsToPath(PI_RESOURCE_ROOTS.extensions),
    segmentsToPath(AGENTS_RESOURCE_ROOTS.extensions),
  ]
}

export function getOpenWaggleExtensionResourceRoot() {
  return segmentsToPath(OPENWAGGLE_RESOURCE_ROOTS.extensions)
}

export function withOpenWaggleResourcePrecedence(
  projectPath: string,
  settings: JsonObject,
  options: OpenWaggleResourcePrecedenceOptions = {},
) {
  const packageSources = getImplicitOpenWaggleExtensionPackageSources(projectPath, options)
  const current = piSettingsFields(settings)
  return {
    ...settings,
    ...(packageSources.length > 0
      ? {
          packages: prependPackageSources(projectPath, current.packages, packageSources),
        }
      : {}),
    skills: prependResourceRoots(
      projectPath,
      current.skills,
      getImplicitResourceRoots(projectPath, 'skills', options),
    ),
    extensions: prependResourceRoots(
      projectPath,
      current.extensions,
      getImplicitExtensionResourceRoots(projectPath, options),
    ),
    prompts: prependResourceRoots(
      projectPath,
      current.prompts,
      getImplicitResourceRoots(projectPath, 'prompts', options),
    ),
    themes: prependResourceRoots(
      projectPath,
      current.themes,
      getImplicitResourceRoots(projectPath, 'themes', options),
    ),
  }
}
