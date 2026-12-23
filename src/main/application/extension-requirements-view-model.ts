import { partitionOpenUrlSchemes } from '@openwaggle/extension-sdk/internal/open-url-scheme'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import type {
  ExtensionCapabilityRequirementView,
  ExtensionNetworkAccessMode,
  ExtensionNetworkRequirementView,
  ExtensionOpenUrlSchemesRequirementView,
  ExtensionPackageRequirementsView,
  ExtensionPrivilegeRequirementView,
  ExtensionRuntimeRequirementView,
} from '@shared/types/extensions'
import type { DiscoveredExtensionPackage } from '../extensions/types'

type ExtensionManifest = NonNullable<DiscoveredExtensionPackage['manifest']>
type ExtensionCapabilityManifestDeclaration = NonNullable<ExtensionManifest['capabilities']>[number]

function runtimeRequirementsToView(manifest: ExtensionManifest) {
  const requirements: ExtensionRuntimeRequirementView[] = []

  for (const requirement of manifest.runtimeRequirements ?? []) {
    if (requirement.binary !== undefined) {
      requirements.push({
        kind: OPENWAGGLE_EXTENSION.REQUIREMENT_KIND.RUNTIME_BINARY,
        id: requirement.id,
        label: requirement.label,
        resolution: OPENWAGGLE_EXTENSION.RUNTIME_REQUIREMENT_RESOLUTION.DIAGNOSTIC_ONLY,
        binary: requirement.binary,
      })
      continue
    }

    if (requirement.command !== undefined) {
      requirements.push({
        kind: OPENWAGGLE_EXTENSION.REQUIREMENT_KIND.RUNTIME_COMMAND,
        id: requirement.id,
        label: requirement.label,
        resolution: OPENWAGGLE_EXTENSION.RUNTIME_REQUIREMENT_RESOLUTION.DIAGNOSTIC_ONLY,
        path: requirement.command,
      })
    }
  }

  return requirements
}

function capabilityRequirementToView(capability: ExtensionCapabilityManifestDeclaration) {
  return {
    kind: OPENWAGGLE_EXTENSION.REQUIREMENT_KIND.PRIVILEGED_CAPABILITY,
    id: capability.id,
    label: `Capability: ${capability.id}`,
    capabilityId: capability.id,
    ...(capability.methods !== undefined ? { methods: capability.methods } : {}),
    ...(capability.scopes !== undefined ? { scopes: capability.scopes } : {}),
  } satisfies ExtensionCapabilityRequirementView
}

function hasEntries(entries: readonly unknown[] | undefined) {
  return entries !== undefined && entries.length > 0
}

function hasVisualContributions(manifest: ExtensionManifest) {
  const contributions = manifest.contributions
  if (!contributions) {
    return false
  }

  return (
    hasEntries(contributions.routes) ||
    hasEntries(contributions.settingsSections) ||
    hasEntries(contributions.sidePanels) ||
    hasEntries(contributions.dialogs) ||
    hasEntries(contributions.transcriptRenderers) ||
    hasEntries(contributions.toolRenderers) ||
    hasEntries(contributions.customMessageRenderers) ||
    hasEntries(contributions.interactionRenderers) ||
    hasEntries(contributions.statusWidgets)
  )
}

function uniqueNetworkAccessModes(modes: readonly ExtensionNetworkAccessMode[]) {
  const uniqueModes: ExtensionNetworkAccessMode[] = []
  const seenModes = new Set<ExtensionNetworkAccessMode>()
  for (const mode of modes) {
    if (!seenModes.has(mode)) {
      seenModes.add(mode)
      uniqueModes.push(mode)
    }
  }
  return uniqueModes
}

function networkAccessModes(manifest: ExtensionManifest) {
  const modes: ExtensionNetworkAccessMode[] = []

  if (manifest.trusted?.main !== undefined || manifest.trusted?.renderer !== undefined) {
    modes.push(OPENWAGGLE_EXTENSION.NETWORK_ACCESS_MODE.DIRECT)
  }
  if (hasVisualContributions(manifest)) {
    modes.push(OPENWAGGLE_EXTENSION.NETWORK_ACCESS_MODE.RESTRICTED)
  }
  if (modes.length === 0) {
    modes.push(OPENWAGGLE_EXTENSION.NETWORK_ACCESS_MODE.BROKERED)
  }

  return uniqueNetworkAccessModes(modes)
}

function networkRequirementToView(manifest: ExtensionManifest, origins: readonly string[]) {
  if (origins.length === 0) {
    return null
  }

  return {
    kind: OPENWAGGLE_EXTENSION.REQUIREMENT_KIND.PRIVILEGED_NETWORK,
    id: OPENWAGGLE_EXTENSION.PRIVILEGE_GRANT.NETWORK,
    label: 'Network access',
    origins,
    accessModes: networkAccessModes(manifest),
  } satisfies ExtensionNetworkRequirementView
}

function openUrlSchemesRequirementToView(declared: readonly string[]) {
  if (declared.length === 0) return null
  const { opened, ignored } = partitionOpenUrlSchemes(declared)
  return {
    kind: OPENWAGGLE_EXTENSION.REQUIREMENT_KIND.PRIVILEGED_OPEN_URL_SCHEMES,
    id: OPENWAGGLE_EXTENSION.PRIVILEGE_GRANT.OPEN_URL_SCHEMES,
    label: 'Links to other apps',
    schemes: opened,
    ignored: ignored.map((entry) => entry.scheme),
  } satisfies ExtensionOpenUrlSchemesRequirementView
}

function localBuildRequirementToView(extensionPackage: DiscoveredExtensionPackage) {
  const manifest = extensionPackage.manifest
  const requiresLocalBuild =
    extensionPackage.buildPlan?.buildRequired === true ||
    manifest?.install?.source === OPENWAGGLE_EXTENSION.INSTALL_SOURCE.LOCAL_BUILD

  if (!requiresLocalBuild) {
    return null
  }

  return {
    kind: OPENWAGGLE_EXTENSION.REQUIREMENT_KIND.PRIVILEGED_LOCAL_BUILD,
    id: OPENWAGGLE_EXTENSION.PRIVILEGE_GRANT.LOCAL_BUILD,
    label: 'Local build step',
    command: extensionPackage.buildPlan?.command ?? manifest?.build?.command ?? null,
    outputCount:
      extensionPackage.buildPlan?.outputPaths.length ?? manifest?.builtArtifacts.length ?? 0,
  } satisfies ExtensionPrivilegeRequirementView
}

function trustedRuntimeRequirementsToView(manifest: ExtensionManifest) {
  const requirements: ExtensionPrivilegeRequirementView[] = []

  if (manifest.trusted?.main !== undefined) {
    requirements.push({
      kind: OPENWAGGLE_EXTENSION.REQUIREMENT_KIND.PRIVILEGED_TRUSTED_MAIN,
      id: OPENWAGGLE_EXTENSION.PRIVILEGE_GRANT.TRUSTED_MAIN,
      label: 'Code in the main process',
      path: manifest.trusted.main,
    })
  }
  if (manifest.trusted?.renderer !== undefined) {
    requirements.push({
      kind: OPENWAGGLE_EXTENSION.REQUIREMENT_KIND.PRIVILEGED_TRUSTED_RENDERER,
      id: OPENWAGGLE_EXTENSION.PRIVILEGE_GRANT.TRUSTED_RENDERER,
      label: 'Code in the app window',
      path: manifest.trusted.renderer,
    })
  }

  return requirements
}

function privilegeRequirementsToView(extensionPackage: DiscoveredExtensionPackage) {
  const manifest = extensionPackage.manifest
  if (!manifest) {
    return [] satisfies readonly ExtensionPrivilegeRequirementView[]
  }

  const requirements: ExtensionPrivilegeRequirementView[] = []
  for (const capability of manifest.capabilities ?? []) {
    requirements.push(capabilityRequirementToView(capability))
  }

  const networkRequirement = networkRequirementToView(manifest, manifest.network?.origins ?? [])
  if (networkRequirement) {
    requirements.push(networkRequirement)
  }

  const openUrlSchemesRequirement = openUrlSchemesRequirementToView(manifest.openUrlSchemes ?? [])
  if (openUrlSchemesRequirement) {
    requirements.push(openUrlSchemesRequirement)
  }

  const localBuildRequirement = localBuildRequirementToView(extensionPackage)
  if (localBuildRequirement) {
    requirements.push(localBuildRequirement)
  }

  requirements.push(...trustedRuntimeRequirementsToView(manifest))
  return requirements
}

/** The package's runtime needs and the privileges its manifest declares, for information. */
export function requirementsToView(extensionPackage: DiscoveredExtensionPackage) {
  const view: ExtensionPackageRequirementsView = extensionPackage.manifest
    ? {
        runtime: runtimeRequirementsToView(extensionPackage.manifest),
        privileges: privilegeRequirementsToView(extensionPackage),
      }
    : { runtime: [], privileges: [] }
  return view
}
