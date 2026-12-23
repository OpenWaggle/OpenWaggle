import type { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import type { ExtensionDirectoryCategory } from '@shared/extensions-directory/contract'
import type { SchemaType } from '@shared/schema'
import type {
  extensionListPackagesInputSchema,
  extensionSetEnabledInputSchema,
  extensionSetProjectDisabledInputSchema,
} from '@shared/schemas/extensions'
import type { ExtensionInstallSourceView } from './extension-install'
import type { ExtensionPackageScopeView } from './extension-package-scope'

type ConstantValue<TObject> = TObject[keyof TObject]

export type ExtensionDiagnosticSeverity = ConstantValue<
  typeof OPENWAGGLE_EXTENSION.DIAGNOSTIC.SEVERITY
>
export type ExtensionDiagnosticCode = ConstantValue<typeof OPENWAGGLE_EXTENSION.DIAGNOSTIC.CODE>

export interface ExtensionDiagnosticView {
  readonly severity: ExtensionDiagnosticSeverity
  readonly code: ExtensionDiagnosticCode
  readonly message: string
  readonly path?: string
}

export type {
  ExtensionContributionEligibilityView,
  ExtensionContributionIconView,
  ExtensionContributionRegistryEntry,
  ExtensionContributionRegistryView,
  ExtensionContributionTargetView,
  ExtensionListContributionsInput,
  ExtensionRuntimeModuleAccessInput,
} from './extension-contribution-registry'
export type {
  ExtensionLifecycleMutationTarget,
  ExtensionPackageLifecycleScope,
  ExtensionPackageScopeView,
} from './extension-package-scope'
export type {
  ExtensionApplyPackageRemoveInput,
  ExtensionApplyPackageWriteInput,
  ExtensionPackageRemoveProposalView,
  ExtensionPackageWriteProposalView,
  ExtensionProposePackageRemoveInput,
  ExtensionProposePackageWriteInput,
} from './extension-package-workflow'

export type ExtensionListPackagesInput = SchemaType<typeof extensionListPackagesInputSchema>
export type ExtensionSetEnabledInput = SchemaType<typeof extensionSetEnabledInputSchema>
export type ExtensionSetProjectDisabledInput = SchemaType<
  typeof extensionSetProjectDisabledInputSchema
>

export interface ExtensionSdkCompatibilityView {
  readonly hostVersion: string
  readonly requiredRange: string
  readonly compatible: boolean
  readonly reason?: string
}

export interface ExtensionManifestSummary {
  readonly id: string
  readonly name: string
  readonly version: string
  readonly description: string | null
  /** The manifest's Browse category, listed as `other` when unknown or missing (ADR 0096). */
  readonly category: ExtensionDirectoryCategory
  readonly sdkRange: string
  readonly sourceFileCount: number
  readonly builtArtifactCount: number
  readonly capabilityCount: number
  readonly contributionCount: number
  /** `contributions.memoryProviders`: registered by its `trusted.main`, never a registry entry. */
  readonly memoryProviderCount: number
  readonly piResourceRootCount: number
  readonly trustedMain: boolean
  readonly trustedRenderer: boolean
  readonly runtimeRequirementCount: number
}

export type ExtensionInstallSource = ConstantValue<typeof OPENWAGGLE_EXTENSION.INSTALL_SOURCE>
export type ExtensionBuildRunStatus = ConstantValue<typeof OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS>
export type ExtensionNetworkAccessMode = ConstantValue<
  typeof OPENWAGGLE_EXTENSION.NETWORK_ACCESS_MODE
>
export type ExtensionContributionFamily = ConstantValue<
  typeof OPENWAGGLE_EXTENSION.CONTRIBUTION_FAMILY
>
export type ExtensionContributionRuntime = ConstantValue<
  typeof OPENWAGGLE_EXTENSION.CONTRIBUTION_RUNTIME
>
export type ExtensionExecutionPlacement = ConstantValue<
  typeof OPENWAGGLE_EXTENSION.EXECUTION_PLACEMENT
>

export interface ExtensionBuildPlanView {
  readonly installSource: ExtensionInstallSource
  readonly command: string | null
  readonly outputCount: number
  /** The package is built on this computer, automatically, before it runs (ADR 0096). */
  readonly buildRequired: boolean
  /** Whether a build ran successfully for the package's current sources. */
  readonly built: boolean
  readonly inputHash: string | null
}

export interface ExtensionRuntimeBinaryRequirementView {
  readonly kind: typeof OPENWAGGLE_EXTENSION.REQUIREMENT_KIND.RUNTIME_BINARY
  readonly id: string
  readonly label: string
  readonly resolution: typeof OPENWAGGLE_EXTENSION.RUNTIME_REQUIREMENT_RESOLUTION.DIAGNOSTIC_ONLY
  readonly binary: string
}

export interface ExtensionRuntimeCommandRequirementView {
  readonly kind: typeof OPENWAGGLE_EXTENSION.REQUIREMENT_KIND.RUNTIME_COMMAND
  readonly id: string
  readonly label: string
  readonly resolution: typeof OPENWAGGLE_EXTENSION.RUNTIME_REQUIREMENT_RESOLUTION.DIAGNOSTIC_ONLY
  readonly path: string
}

export type ExtensionRuntimeRequirementView =
  | ExtensionRuntimeBinaryRequirementView
  | ExtensionRuntimeCommandRequirementView

export interface ExtensionCapabilityRequirementView {
  readonly kind: typeof OPENWAGGLE_EXTENSION.REQUIREMENT_KIND.PRIVILEGED_CAPABILITY
  readonly id: string
  readonly label: string
  readonly capabilityId: string
  readonly methods?: readonly string[]
  readonly scopes?: readonly string[]
}

export interface ExtensionNetworkRequirementView {
  readonly kind: typeof OPENWAGGLE_EXTENSION.REQUIREMENT_KIND.PRIVILEGED_NETWORK
  readonly id: typeof OPENWAGGLE_EXTENSION.PRIVILEGE_GRANT.NETWORK
  readonly label: string
  readonly origins: readonly string[]
  readonly accessModes: readonly ExtensionNetworkAccessMode[]
}

/**
 * The schemes besides https its Memory notes' links may open in other apps (Q53): those on the
 * SDK's allow list, and the declared ones OpenWaggle ignores (Q66).
 */
export interface ExtensionOpenUrlSchemesRequirementView {
  readonly kind: typeof OPENWAGGLE_EXTENSION.REQUIREMENT_KIND.PRIVILEGED_OPEN_URL_SCHEMES
  readonly id: typeof OPENWAGGLE_EXTENSION.PRIVILEGE_GRANT.OPEN_URL_SCHEMES
  readonly label: string
  readonly schemes: readonly string[]
  readonly ignored: readonly string[]
}

export interface ExtensionLocalBuildRequirementView {
  readonly kind: typeof OPENWAGGLE_EXTENSION.REQUIREMENT_KIND.PRIVILEGED_LOCAL_BUILD
  readonly id: typeof OPENWAGGLE_EXTENSION.PRIVILEGE_GRANT.LOCAL_BUILD
  readonly label: string
  readonly command: string | null
  readonly outputCount: number
}

export interface ExtensionTrustedMainRequirementView {
  readonly kind: typeof OPENWAGGLE_EXTENSION.REQUIREMENT_KIND.PRIVILEGED_TRUSTED_MAIN
  readonly id: typeof OPENWAGGLE_EXTENSION.PRIVILEGE_GRANT.TRUSTED_MAIN
  readonly label: string
  readonly path: string
}

export interface ExtensionTrustedRendererRequirementView {
  readonly kind: typeof OPENWAGGLE_EXTENSION.REQUIREMENT_KIND.PRIVILEGED_TRUSTED_RENDERER
  readonly id: typeof OPENWAGGLE_EXTENSION.PRIVILEGE_GRANT.TRUSTED_RENDERER
  readonly label: string
  readonly path: string
}

export type ExtensionPrivilegeRequirementView =
  | ExtensionCapabilityRequirementView
  | ExtensionNetworkRequirementView
  | ExtensionOpenUrlSchemesRequirementView
  | ExtensionLocalBuildRequirementView
  | ExtensionTrustedMainRequirementView
  | ExtensionTrustedRendererRequirementView

/**
 * What the package needs on this computer and what its manifest declares it may use. The
 * declarations are the limit of what it can use, shown for information: installing it was
 * trusting it, so nothing here asks for consent (ADR 0096).
 */
export interface ExtensionPackageRequirementsView {
  readonly runtime: readonly ExtensionRuntimeRequirementView[]
  readonly privileges: readonly ExtensionPrivilegeRequirementView[]
}

/** The person's choice about an extension, and what happened when it was built and loaded. */
export interface ExtensionLifecycleView {
  /** False only when the person turned the extension off; a found extension is on. */
  readonly enabled: boolean
  /** Whether it runs now: on, not turned off for the project in view, and its files can run. */
  readonly running: boolean
  readonly buildStatus: ExtensionBuildRunStatus
  readonly buildLog: string | null
  /** Its current files failed to load; it loads again once they change or it is turned on again. */
  readonly loadFailed: boolean
  readonly diagnostics: readonly ExtensionDiagnosticView[]
}

export interface ExtensionProjectOverrideView {
  readonly projectPath: string
  readonly disabled: boolean
  readonly updatedAt: number | null
}

export interface ExtensionPackageSummary {
  readonly id: string
  readonly scope: ExtensionPackageScopeView
  readonly packagePath: string
  readonly manifestPath: string
  /** The browsable https repository it was installed from, when its install recorded one. */
  readonly repository: string | null
  /** Where it was installed from; null for a package placed in the extension folder by hand. */
  readonly installSource: ExtensionInstallSourceView | null
  readonly manifest: ExtensionManifestSummary | null
  readonly buildPlan: ExtensionBuildPlanView | null
  readonly requirements?: ExtensionPackageRequirementsView
  readonly contentHash: string | null
  readonly sdkCompatibility: ExtensionSdkCompatibilityView | null
  readonly lifecycle: ExtensionLifecycleView
  readonly projectOverride: ExtensionProjectOverrideView | null
  readonly projectOverrides: readonly ExtensionProjectOverrideView[]
  readonly diagnostics: readonly ExtensionDiagnosticView[]
}

export interface ExtensionManagerView {
  readonly projectPath: string | null
  readonly projectPaths: readonly string[]
  readonly packages: readonly ExtensionPackageSummary[]
}
