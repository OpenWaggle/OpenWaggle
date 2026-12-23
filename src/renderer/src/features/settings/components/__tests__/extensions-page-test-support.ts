import {
  type ExtensionDirectoryEntry,
  extensionDirectoryInstallSource,
} from '@shared/extensions-directory/contract'
import type { ExtensionDirectoryView } from '@shared/types/extension-directory'
import type {
  ExtensionInstallInput,
  ExtensionUninstallInput,
  ExtensionUpdateInput,
} from '@shared/types/extension-install'
import type {
  ExtensionContributionRegistryView,
  ExtensionManagerView,
  ExtensionPackageSummary,
  ExtensionSetEnabledInput,
  ExtensionSetProjectDisabledInput,
} from '@shared/types/extensions'
import { vi } from 'vitest'
import { RUNNING_LIFECYCLE } from './extension-lifecycle-view-fixtures'

/*
 * A stand-in for the Session Host behind the Extensions page (issue #671): it keeps installed
 * packages and answers each channel the page calls the way the real bridge does, with the shapes
 * of the shared types, so a test drives the page and reads what it shows.
 */

export const PROJECT = '/tmp/project'

export function installedPackage(id: string, overrides: Partial<ExtensionPackageSummary> = {}) {
  const packagePath = `/home/me/.openwaggle/extensions/${id}`
  const summary: ExtensionPackageSummary = {
    id,
    scope: { kind: 'global', label: 'Global' },
    packagePath,
    manifestPath: `${packagePath}/openwaggle.extension.json`,
    repository: `https://github.com/acme/${id}`,
    installSource: { kind: 'npm', source: `npm:${id}`, pinned: false },
    manifest: {
      id,
      name: `${id} name`,
      version: '1.0.0',
      description: `What ${id} does.`,
      category: 'usage',
      sdkRange: '>=0.1.0 <0.2.0',
      sourceFileCount: 1,
      builtArtifactCount: 1,
      capabilityCount: 0,
      contributionCount: 0,
      memoryProviderCount: 0,
      piResourceRootCount: 0,
      trustedMain: false,
      trustedRenderer: false,
      runtimeRequirementCount: 0,
    },
    buildPlan: null,
    requirements: { runtime: [], privileges: [] },
    contentHash: 'abcdef1234567890',
    sdkCompatibility: { hostVersion: '0.1.0', requiredRange: '>=0.1.0 <0.2.0', compatible: true },
    lifecycle: RUNNING_LIFECYCLE,
    projectOverride: null,
    projectOverrides: [{ projectPath: PROJECT, disabled: false, updatedAt: null }],
    diagnostics: [],
    ...overrides,
  }
  return summary
}

export function listed(id: string, overrides: Partial<ExtensionDirectoryEntry> = {}) {
  const entry: ExtensionDirectoryEntry = {
    id,
    name: `${id} name`,
    description: `What ${id} does.`,
    author: 'acme',
    category: 'workflow',
    version: '1.0.0',
    source: { kind: 'npm', packageName: id },
    repository: `https://github.com/acme/${id}`,
    stars: 10,
    monthlyDownloads: 100,
    updatedAt: '2026-12-01T00:00:00Z',
    publishedAt: '2026-01-01T00:00:00Z',
    label: null,
    ...overrides,
  }
  return entry
}

export function directoryView(
  entries: readonly ExtensionDirectoryEntry[],
  overrides: Partial<ExtensionDirectoryView> = {},
) {
  const view: ExtensionDirectoryView = {
    directory: { formatVersion: 1, generatedAt: '2026-12-21T00:00:00Z', entries },
    origin: 'published',
    fetchedAt: 1,
    refreshError: null,
    ...overrides,
  }
  return view
}

const EMPTY_REGISTRY: ExtensionContributionRegistryView = {
  projectPaths: [PROJECT],
  entries: [],
  diagnostics: [],
}

interface ExtensionsHostState {
  packages: ExtensionPackageSummary[]
  directory: ExtensionDirectoryView
  registry: ExtensionContributionRegistryView
}

export const extensionsHost: ExtensionsHostState = {
  packages: [],
  directory: directoryView([]),
  registry: EMPTY_REGISTRY,
}

function view() {
  const managerView: ExtensionManagerView = {
    projectPath: PROJECT,
    projectPaths: [PROJECT],
    packages: [...extensionsHost.packages],
  }
  return managerView
}

function replacePackage(
  id: string,
  change: (summary: ExtensionPackageSummary) => ExtensionPackageSummary,
) {
  extensionsHost.packages = extensionsHost.packages.map((each) =>
    each.id === id ? change(each) : each,
  )
}

/** The id a source installs: a listed entry's manifest id, else the source's last path segment. */
function idOfSource(source: string) {
  const entry = extensionsHost.directory.directory.entries.find(
    (each) => extensionDirectoryInstallSource(each.source) === source,
  )
  if (entry !== undefined) return entry.id
  return (
    source
      .replace(/^npm:/u, '')
      .replace(/@[^/@]*$/u, '')
      .split('/')
      .at(-1) ?? source
  )
}

export const fakeExtensionsApi = {
  listExtensionPackages: vi.fn(async () => view()),
  listExtensionContributions: vi.fn(async () => extensionsHost.registry),
  setExtensionEnabled: vi.fn(async (input: ExtensionSetEnabledInput) => {
    replacePackage(input.extensionId, (each) => ({
      ...each,
      lifecycle: { ...each.lifecycle, enabled: input.enabled, running: input.enabled },
    }))
    return view()
  }),
  setExtensionProjectDisabled: vi.fn(async (input: ExtensionSetProjectDisabledInput) => {
    replacePackage(input.extensionId, (each) => ({
      ...each,
      projectOverrides: each.projectOverrides.map((override) =>
        override.projectPath === input.projectPath
          ? { ...override, disabled: input.disabled }
          : override,
      ),
    }))
    return view()
  }),
  installExtension: vi.fn(async (input: ExtensionInstallInput) => {
    const id = idOfSource(input.source)
    const kind = input.source.startsWith('npm:') ? ('npm' as const) : ('git' as const)
    const installSource = { kind, source: input.source, pinned: false }
    // An install replaces the id's install in the same scope, as the Host does.
    const replaced = extensionsHost.packages.find(
      (each) => each.id === id && each.scope.kind === input.scope.kind,
    )
    extensionsHost.packages = [
      ...extensionsHost.packages.filter((each) => each !== replaced),
      installedPackage(id, { installSource }),
    ]
    return {
      extension: {
        id,
        name: `${id} name`,
        version: '1.0.0',
        scope: input.scope,
        packagePath: `/home/me/.openwaggle/extensions/${id}`,
        source: installSource,
        repository: null,
        enabled: true,
      },
      replacedVersion: replaced?.manifest?.version ?? null,
      replaced: replaced !== undefined,
    }
  }),
  updateExtensions: vi.fn(async (input: ExtensionUpdateInput) => {
    const id = input.extensionId ?? ''
    const listedVersion =
      extensionsHost.directory.directory.entries.find((e) => e.id === id)?.version ?? '1.0.0'
    replacePackage(id, (each) => ({
      ...each,
      manifest: each.manifest === null ? null : { ...each.manifest, version: listedVersion },
    }))
    return {
      scope: input.scope,
      extensions: [
        {
          id,
          status: 'updated' as const,
          fromVersion: '1.0.0',
          toVersion: listedVersion,
          source: { kind: 'npm' as const, source: `npm:${id}`, pinned: false },
        },
      ],
    }
  }),
  uninstallExtension: vi.fn(async (input: ExtensionUninstallInput) => {
    extensionsHost.packages = extensionsHost.packages.filter(
      (each) => each.id !== input.extensionId,
    )
    return {
      id: input.extensionId,
      scope: input.scope,
      removal: 'deleted' as const,
      packagePath: '',
    }
  }),
  getExtensionDirectory: vi.fn(async () => extensionsHost.directory),
  selectExtensionInstallSource: vi.fn<(kind: 'zip' | 'folder') => Promise<string | null>>(
    async () => null,
  ),
  showConfirm: vi.fn(async () => true),
  openExternal: vi.fn(async () => undefined),
  getProviderModels: vi.fn(async () => []),
  updateSettings: vi.fn(async () => undefined),
}

/** Starts each test from an empty Host with these packages and this list. */
export function resetExtensionsHost(
  input: {
    readonly packages?: readonly ExtensionPackageSummary[]
    readonly directory?: ExtensionDirectoryView
    readonly registry?: ExtensionContributionRegistryView
  } = {},
) {
  extensionsHost.packages = [...(input.packages ?? [])]
  extensionsHost.directory = input.directory ?? directoryView([])
  extensionsHost.registry = input.registry ?? EMPTY_REGISTRY
  for (const mock of Object.values(fakeExtensionsApi)) mock.mockClear()
  fakeExtensionsApi.showConfirm.mockImplementation(async () => true)
  fakeExtensionsApi.selectExtensionInstallSource.mockImplementation(async () => null)
}
