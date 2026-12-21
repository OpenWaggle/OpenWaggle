import { match } from '@diegogbrisa/ts-match'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import type {
  ExtensionDirectoryCategory,
  ExtensionDirectoryEntry,
} from '@shared/extensions-directory/contract'
import type { ExtensionInstallSourceView } from '@shared/types/extension-install'
import type {
  ExtensionContributionRegistryView,
  ExtensionPackageSummary,
  ExtensionPrivilegeRequirementView,
} from '@shared/types/extensions'

/*
 * What the Extensions page (issue #671, ADR 0094) shows for each installed extension: its scope
 * group, its entry in the extension list (for its label and a newer version), its source and what
 * it can use, in a few words.
 */

export interface ExtensionScopeGroup {
  readonly key: string
  readonly title: string
  readonly subtitle: string
  readonly packages: readonly ExtensionPackageSummary[]
}

export function packageKey(extensionPackage: ExtensionPackageSummary) {
  const scopeId =
    extensionPackage.scope.kind === OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND
      ? extensionPackage.scope.projectPath
      : OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_ID
  return `${extensionPackage.scope.kind}:${scopeId}:${extensionPackage.id}`
}

/** All projects first, then each project in view, each with its own extensions. */
export function buildScopeGroups(input: {
  readonly packages: readonly ExtensionPackageSummary[]
  readonly projectPaths: readonly string[]
  readonly projectLabel: (projectPath: string) => string
}) {
  const global: ExtensionScopeGroup = {
    key: 'global',
    title: 'All projects',
    subtitle: 'Installed for OpenWaggle; each project can turn one off.',
    packages: input.packages.filter(
      (extensionPackage) => extensionPackage.scope.kind === OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND,
    ),
  }
  const projects = input.projectPaths.map((projectPath) => {
    const group: ExtensionScopeGroup = {
      key: `project:${projectPath}`,
      title: input.projectLabel(projectPath),
      subtitle: 'Installed in this project only.',
      packages: input.packages.filter(
        (extensionPackage) =>
          extensionPackage.scope.kind === OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND &&
          extensionPackage.scope.projectPath === projectPath,
      ),
    }
    return group
  })
  return [global, ...projects.filter((group) => group.packages.length > 0)]
}

/** The list's entry for an installed extension, matched by its manifest id. */
export function directoryEntryFor(
  entries: readonly ExtensionDirectoryEntry[],
  extensionPackage: ExtensionPackageSummary,
) {
  return entries.find((entry) => entry.id === extensionPackage.id) ?? null
}

const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/u
const SEMVER_PARTS = 3

/** Compares two versions as semver; null when either is not one. Prereleases sort first. */
export function compareVersions(left: string, right: string) {
  const a = SEMVER.exec(left.trim())
  const b = SEMVER.exec(right.trim())
  if (a === null || b === null) return null
  for (let index = 1; index <= SEMVER_PARTS; index += 1) {
    const difference = Number(a[index]) - Number(b[index])
    if (difference !== 0) return Math.sign(difference)
  }
  const aPre = a[SEMVER_PARTS + 1]
  const bPre = b[SEMVER_PARTS + 1]
  if (aPre === bPre) return 0
  if (aPre === undefined) return 1
  if (bPre === undefined) return -1
  return Math.sign(aPre.localeCompare(bPre, 'en', { numeric: true }))
}

function sameSource(source: ExtensionInstallSourceView, entry: ExtensionDirectoryEntry) {
  if (entry.source.kind === 'npm') {
    if (source.kind !== 'npm') return false
    const spec = source.source.replace(/^npm:/u, '').trim()
    return spec === entry.source.packageName || spec.startsWith(`${entry.source.packageName}@`)
  }
  return source.kind === 'git'
}

/**
 * The newer version the list has for an installed extension, when Update would fetch it: the
 * install came from npm or git, is not pinned to a version or ref, and the listed version is
 * higher than the installed one.
 */
export function availableUpdate(
  extensionPackage: ExtensionPackageSummary,
  entry: ExtensionDirectoryEntry | null,
) {
  const source = extensionPackage.installSource
  const installedVersion = extensionPackage.manifest?.version
  if (entry === null || source === null || source.pinned || installedVersion === undefined) {
    return null
  }
  if (!sameSource(source, entry)) return null
  return compareVersions(entry.version, installedVersion) === 1 ? entry.version : null
}

const SOURCE_LABEL: Readonly<Record<ExtensionInstallSourceView['kind'], string>> = {
  npm: 'from npm',
  git: 'from git',
  zip: 'from a .zip',
  folder: 'from a folder',
}

export function sourceLabel(extensionPackage: ExtensionPackageSummary) {
  const source = extensionPackage.installSource
  if (source === null) return 'placed by hand'
  return `${SOURCE_LABEL[source.kind]}${source.pinned ? ', pinned' : ''}`
}

const { REQUIREMENT_KIND } = OPENWAGGLE_EXTENSION

function originHost(origin: string) {
  return origin.replace(/^https:\/\//u, '')
}

function privilegeWords(privilege: ExtensionPrivilegeRequirementView) {
  return match(privilege)
    .with({ kind: REQUIREMENT_KIND.PRIVILEGED_CAPABILITY }, (capability) => capability.capabilityId)
    .with(
      { kind: REQUIREMENT_KIND.PRIVILEGED_NETWORK },
      (network) => `network ${network.origins.map(originHost).join(', ')}`,
    )
    .with({ kind: REQUIREMENT_KIND.PRIVILEGED_LOCAL_BUILD }, () => 'a local build')
    .with({ kind: REQUIREMENT_KIND.PRIVILEGED_TRUSTED_MAIN }, () => 'main-process code')
    .with({ kind: REQUIREMENT_KIND.PRIVILEGED_TRUSTED_RENDERER }, () => 'code in the app window')
    .exhaustive()
}

/** What the manifest lets it use, in a few words: `Can use: storage, network api.x.com`. */
export function useSummary(extensionPackage: ExtensionPackageSummary) {
  const words = (extensionPackage.requirements?.privileges ?? []).map(privilegeWords)
  return words.length === 0 ? 'Uses only its own storage' : `Can use: ${words.join(', ')}`
}

/** The registry with only this extension's contributions, for its own settings sections. */
export function registryForPackage(
  registry: ExtensionContributionRegistryView | null,
  extensionPackage: ExtensionPackageSummary,
) {
  if (registry === null) return null
  const scoped: ExtensionContributionRegistryView = {
    ...registry,
    entries: registry.entries.filter(
      (entry) =>
        entry.extensionId === extensionPackage.id &&
        entry.packagePath === extensionPackage.packagePath,
    ),
    diagnostics: [],
  }
  return scoped
}

export function packageCategory(extensionPackage: ExtensionPackageSummary) {
  const category: ExtensionDirectoryCategory = extensionPackage.manifest?.category ?? 'other'
  return category
}
