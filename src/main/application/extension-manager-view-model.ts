import { extensionDirectoryCategory } from '@shared/extensions-directory/contract'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import type { ExtensionContributions } from '@shared/schemas/extensions'
import type {
  ExtensionLifecycleView,
  ExtensionManifestSummary,
  ExtensionPackageScopeView,
  ExtensionProjectOverrideView,
} from '@shared/types/extensions'
import {
  hasRuntimeLoadFailure,
  isExtensionBuildReady,
  isExtensionPackageRunnable,
  isExtensionTurnedOn,
} from '../extensions/runtime-eligibility'
import { currentLifecycleDiagnostics } from '../extensions/runtime-load-failure'
import type {
  DiscoveredExtensionPackage,
  ExtensionDiagnostic,
  ExtensionLifecycleState,
  ExtensionPackageScope,
  ExtensionProjectOverrideState,
} from '../extensions/types'
import { requirementsToView } from './extension-requirements-view-model'

function scopeToView(scope: ExtensionPackageScope) {
  if (scope.kind === OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND) {
    return {
      kind: OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND,
      label: 'Global',
    } satisfies ExtensionPackageScopeView
  }

  return {
    kind: OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND,
    label: 'Project',
    projectPath: scope.projectPath,
  } satisfies ExtensionPackageScopeView
}

function contributionCount(entries: readonly unknown[] | undefined) {
  return entries ? entries.length : 0
}

function countContributionFamilies(contributions: ExtensionContributions | undefined) {
  if (!contributions) {
    return 0
  }

  return (
    contributionCount(contributions.commands) +
    contributionCount(contributions.slashCommands) +
    contributionCount(contributions.routes) +
    contributionCount(contributions.settingsSections) +
    contributionCount(contributions.sidePanels) +
    contributionCount(contributions.dialogs) +
    contributionCount(contributions.transcriptRenderers) +
    contributionCount(contributions.toolRenderers) +
    contributionCount(contributions.customMessageRenderers) +
    contributionCount(contributions.interactionRenderers) +
    contributionCount(contributions.statusWidgets) +
    contributionCount(contributions.sessionSummarySections)
  )
}

function manifestToSummary(manifest: NonNullable<DiscoveredExtensionPackage['manifest']>) {
  return {
    id: manifest.id,
    name: manifest.name,
    version: manifest.version,
    description: manifest.description ?? null,
    category: extensionDirectoryCategory(manifest.category),
    sdkRange: manifest.sdk.openwaggle,
    sourceFileCount: manifest.sourceFiles.length,
    builtArtifactCount: manifest.builtArtifacts.length,
    capabilityCount: manifest.capabilities?.length ?? 0,
    contributionCount: countContributionFamilies(manifest.contributions),
    memoryProviderCount: manifest.contributions?.memoryProviders?.length ?? 0,
    piResourceRootCount: manifest.pi?.resourceRoots?.length ?? 0,
    trustedMain: manifest.trusted?.main !== undefined,
    trustedRenderer: manifest.trusted?.renderer !== undefined,
    runtimeRequirementCount: manifest.runtimeRequirements?.length ?? 0,
  } satisfies ExtensionManifestSummary
}

function buildPlanToView(
  extensionPackage: DiscoveredExtensionPackage,
  lifecycle: ExtensionLifecycleState | null,
) {
  const buildPlan = extensionPackage.buildPlan
  if (!buildPlan) {
    return null
  }

  return {
    installSource: buildPlan.installSource,
    command: buildPlan.command,
    outputCount: buildPlan.outputPaths.length,
    buildRequired: buildPlan.buildRequired,
    built: buildPlan.buildRequired && isExtensionBuildReady({ extensionPackage, lifecycle }),
    inputHash: buildPlan.inputHash,
  }
}

function diagnosticsToView(diagnostics: readonly ExtensionDiagnostic[]) {
  return diagnostics.map((diagnostic) => ({
    severity: diagnostic.severity,
    code: diagnostic.code,
    message: diagnostic.message,
    ...(diagnostic.path !== undefined ? { path: diagnostic.path } : {}),
  }))
}

function lifecycleToView(
  state: ExtensionLifecycleState | null,
  lifecycleAvailable: boolean,
  extensionPackage: DiscoveredExtensionPackage,
  projectOverride: { readonly disabled: boolean } | null,
) {
  const enabled = isExtensionTurnedOn(state)
  const view: ExtensionLifecycleView = {
    enabled,
    // An unreadable record may hold the person's Disable, so the extension does not run.
    running:
      lifecycleAvailable &&
      enabled &&
      projectOverride?.disabled !== true &&
      isExtensionPackageRunnable({ extensionPackage, lifecycle: state }),
    buildStatus: state?.buildStatus ?? OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS.NOT_RUN,
    buildLog: state?.buildLog ?? null,
    loadFailed: hasRuntimeLoadFailure({ extensionPackage, lifecycle: state }),
    diagnostics: diagnosticsToView(
      currentLifecycleDiagnostics({ extensionPackage, lifecycle: state }),
    ),
  }
  return view
}

export function projectOverrideToView(
  projectPath: string,
  projectOverride: ExtensionProjectOverrideState | null,
) {
  return {
    projectPath,
    disabled: projectOverride?.disabled ?? false,
    updatedAt: projectOverride?.updatedAt ?? null,
  } satisfies ExtensionProjectOverrideView
}

export function unavailableProjectOverrideToView(projectPath: string) {
  return {
    projectPath,
    disabled: true,
    updatedAt: null,
  } satisfies ExtensionProjectOverrideView
}

function sdkCompatibilityToView(compatibility: DiscoveredExtensionPackage['sdkCompatibility']) {
  if (!compatibility) {
    return null
  }

  return {
    hostVersion: compatibility.hostVersion,
    requiredRange: compatibility.requiredRange,
    compatible: compatibility.compatible,
    ...(compatibility.reason !== undefined ? { reason: compatibility.reason } : {}),
  }
}

export function packageToSummary(input: {
  readonly extensionPackage: DiscoveredExtensionPackage
  readonly lifecycle: ExtensionLifecycleState | null
  readonly lifecycleAvailable: boolean
  readonly projectOverride: ExtensionProjectOverrideView | null
  readonly projectOverrides: readonly ExtensionProjectOverrideView[]
}) {
  return {
    id: input.extensionPackage.id,
    scope: scopeToView(input.extensionPackage.scope),
    packagePath: input.extensionPackage.packagePath,
    manifestPath: input.extensionPackage.manifestPath,
    repository: input.extensionPackage.repository ?? null,
    installSource: input.extensionPackage.installSource ?? null,
    manifest: input.extensionPackage.manifest
      ? manifestToSummary(input.extensionPackage.manifest)
      : null,
    buildPlan: buildPlanToView(input.extensionPackage, input.lifecycle),
    requirements: requirementsToView(input.extensionPackage),
    contentHash: input.extensionPackage.contentHash,
    sdkCompatibility: sdkCompatibilityToView(input.extensionPackage.sdkCompatibility),
    lifecycle: lifecycleToView(
      input.lifecycle,
      input.lifecycleAvailable,
      input.extensionPackage,
      input.projectOverride,
    ),
    projectOverride: input.projectOverride,
    projectOverrides: input.projectOverrides,
    diagnostics: diagnosticsToView(input.extensionPackage.diagnostics),
  }
}
