import { match } from '@openwaggle/ts-match'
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
 * What the Extensions page (issue #671, ADR 0096) shows for each installed extension: its scope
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

const GIT_PREFIX = 'git:'
const URL_SCHEME = /^[a-z][\w+.-]*:\/\//iu
const SCP_LIKE = /^[\w.-]+@(?<host>[^:/]+):(?!\/)(?<path>.*)$/u

/** The package name of an npm source: `npm:@scope/name@1.2.3` is `@scope/name`. */
function npmPackageName(source: string) {
  const spec = source.replace(/^npm:/u, '').trim()
  const versionSeparator = spec.startsWith('@') ? spec.indexOf('@', 1) : spec.indexOf('@')
  return versionSeparator < 0 ? spec : spec.slice(0, versionSeparator)
}

/** The host of a URL-form source as written, after any user name: where `%` escapes hide. */
const URL_AUTHORITY = /^[a-z][\w+.-]*:\/\/(?<authority>[^/?#]*)/iu
/** Hosts that compare owner and repository names case-blind, so their paths are lowercased. */
const CASE_BLIND_PATH_HOSTS: ReadonlySet<string> = new Set([
  'github.com',
  'gitlab.com',
  'bitbucket.org',
])

/**
 * The host (with its port, for a URL) and path of a git source, or null for one whose host is
 * escaped or whose URL path holds `@`, which URL readers and Pi's `@ref` split in different places.
 */
function hostAndPath(body: string) {
  if (URL_SCHEME.test(body)) {
    const authority = URL_AUTHORITY.exec(body)?.groups?.authority ?? ''
    if (authority.slice(authority.lastIndexOf('@') + 1).includes('%')) return null
    try {
      const url = new URL(body)
      return url.pathname.includes('@') ? null : { host: url.host, path: url.pathname }
    } catch {
      return null
    }
  }
  const scp = SCP_LIKE.exec(body)
  const parts =
    scp?.groups === undefined
      ? shorthandHostAndPath(body)
      : { host: scp.groups.host ?? '', path: scp.groups.path ?? '' }
  return parts === null || parts.host.includes('%') ? null : parts
}

function shorthandHostAndPath(body: string) {
  const slash = body.indexOf('/')
  return slash < 0 ? null : { host: body.slice(0, slash), path: body.slice(slash + 1) }
}

/**
 * The repository a git source or clone URL names, as `host/owner/repo`, so every way of writing
 * one repository compares equal: `git:github.com/acme/a@v1`, `https://github.com/acme/a.git#v1`,
 * `git@github.com:acme/a.git` and `ssh://git@github.com/acme/a`. The host is lowercased and keeps
 * a URL's port; the path is lowercased only on GitHub, GitLab and Bitbucket, which ignore its case.
 * Null when it names none, or when it could name another host to another reader: a `\`, a `%` in
 * the host, or an `@` in a URL's path.
 */
export function gitRepositoryRoot(source: string) {
  if (source.includes('\\')) return null
  const hash = source.indexOf('#')
  const base = (hash < 0 ? source : source.slice(0, hash)).trim()
  const body =
    base.startsWith(GIT_PREFIX) && !base.startsWith(`${GIT_PREFIX}//`)
      ? base.slice(GIT_PREFIX.length)
      : base
  const parts = hostAndPath(body)
  if (parts === null) return null
  const at = parts.path.indexOf('@')
  const path = (at < 0 ? parts.path : parts.path.slice(0, at))
    .replace(/^\/+|\/+$/gu, '')
    .replace(/\.git$/u, '')
  if (parts.host.length === 0 || !path.includes('/')) return null
  const host = parts.host.toLowerCase()
  return `${host}/${CASE_BLIND_PATH_HOSTS.has(host) ? path.toLowerCase() : path}`
}

/**
 * Whether two installs came from one source: the same npm package, git repository, zip or folder,
 * whatever version or ref each named.
 */
export function sameInstallSource(
  left: ExtensionInstallSourceView,
  right: ExtensionInstallSourceView,
) {
  if (left.kind !== right.kind) return false
  if (left.kind === 'npm') return npmPackageName(left.source) === npmPackageName(right.source)
  if (left.kind === 'git') {
    const root = gitRepositoryRoot(left.source)
    return root === null ? left.source === right.source : root === gitRepositoryRoot(right.source)
  }
  return left.source === right.source
}

/**
 * Whether an installed extension came from the list entry's own source: npm by package name, git
 * by repository. A folder, a zip, a fork or another npm package that declares the same manifest id
 * is not the entry, so it gets neither the entry's label nor its newer version.
 */
export function installedFromEntry(
  source: ExtensionInstallSourceView | null,
  entry: ExtensionDirectoryEntry,
) {
  if (source === null) return false
  if (entry.source.kind === 'npm') {
    return source.kind === 'npm' && npmPackageName(source.source) === entry.source.packageName
  }
  if (source.kind !== 'git') return false
  const root = gitRepositoryRoot(source.source)
  return root !== null && root === gitRepositoryRoot(entry.source.url)
}

/** The list's entry for an installed extension: the same manifest id, installed from its source. */
export function directoryEntryFor(
  entries: readonly ExtensionDirectoryEntry[],
  extensionPackage: ExtensionPackageSummary,
) {
  return (
    entries.find(
      (entry) =>
        entry.id === extensionPackage.id &&
        installedFromEntry(extensionPackage.installSource, entry),
    ) ?? null
  )
}

/** The ids of the list's entries that are installed from their own source, for Browse. */
export function installedEntryIds(
  entries: readonly ExtensionDirectoryEntry[],
  packages: readonly ExtensionPackageSummary[],
) {
  const ids = new Set<string>()
  for (const extensionPackage of packages) {
    const entry = directoryEntryFor(entries, extensionPackage)
    if (entry !== null) ids.add(entry.id)
  }
  return ids
}

const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/u
const SEMVER_PARTS = 3

/** Whether a version is a semver pre-release, such as `2.0.0-beta.1`. */
function isPrerelease(version: string) {
  return SEMVER.exec(version.trim())?.[SEMVER_PARTS + 1] !== undefined
}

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

/**
 * The newer version the list has for an installed extension, when Update would fetch it: the
 * install came from npm or git, is not pinned to a version or ref, and the listed version is
 * higher than the installed one. A pre-release is offered only when the installed version is one.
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
  if (!installedFromEntry(source, entry)) return null
  // A release stays on releases: a pre-release is offered only to an install of a pre-release.
  if (isPrerelease(entry.version) && !isPrerelease(installedVersion)) return null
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
    .with({ kind: REQUIREMENT_KIND.PRIVILEGED_OPEN_URL_SCHEMES }, (links) =>
      links.schemes.length === 0
        ? 'no links to other apps'
        : `links to ${links.schemes.map((scheme) => `${scheme}:`).join(', ')}`,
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

/**
 * The category an installed extension's tile shows: its manifest's, else, for a manifest that
 * names none, the category its list entry shows in Browse, so both views draw the same icon.
 */
export function packageCategory(
  extensionPackage: ExtensionPackageSummary,
  entry: ExtensionDirectoryEntry | null,
) {
  const declared = extensionPackage.manifest?.category ?? 'other'
  const category: ExtensionDirectoryCategory =
    declared === 'other' ? (entry?.category ?? 'other') : declared
  return category
}
