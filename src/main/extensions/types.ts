import type { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import type { OpenWaggleExtensionManifest } from '@shared/schemas/extensions'

type ConstantValue<TObject> = TObject[keyof TObject]

export type ExtensionPackageScope =
  | {
      readonly kind: typeof OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND
    }
  | {
      readonly kind: typeof OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND
      readonly projectPath: string
    }

export type ExtensionDiagnosticSeverity = ConstantValue<
  typeof OPENWAGGLE_EXTENSION.DIAGNOSTIC.SEVERITY
>
export type ExtensionDiagnosticCode = ConstantValue<typeof OPENWAGGLE_EXTENSION.DIAGNOSTIC.CODE>

export interface ExtensionDiagnostic {
  readonly severity: ExtensionDiagnosticSeverity
  readonly code: ExtensionDiagnosticCode
  readonly message: string
  readonly path?: string
}

export interface ExtensionSdkCompatibility {
  readonly hostVersion: string
  readonly requiredRange: string
  readonly compatible: boolean
  readonly reason?: string
}

export type ExtensionInstallSource = ConstantValue<typeof OPENWAGGLE_EXTENSION.INSTALL_SOURCE>
export type ExtensionBuildRunStatus = ConstantValue<typeof OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS>

export interface ExtensionBuildPlan {
  readonly installSource: ExtensionInstallSource
  readonly command: string | null
  readonly outputPaths: readonly string[]
  /** The package must be built on this computer before it can run; the build runs on its own. */
  readonly buildRequired: boolean
  readonly inputHash: string | null
}

export interface DiscoveredExtensionPackage {
  readonly id: string
  readonly scope: ExtensionPackageScope
  readonly packagePath: string
  readonly manifestPath: string
  readonly manifest: OpenWaggleExtensionManifest | null
  readonly buildPlan: ExtensionBuildPlan | null
  readonly contentHash: string | null
  readonly sdkCompatibility: ExtensionSdkCompatibility | null
  readonly diagnostics: readonly ExtensionDiagnostic[]
  /**
   * A folder install, which runs from its own folder instead of `<root>/<id>`, so its folder name
   * may differ from its id (issue #671).
   */
  readonly linkedFolder?: true
  /** The browsable repository its install record names (issue #671). */
  readonly repository?: string
  /** The source its install record names; none for a package placed by hand (issue #671). */
  readonly installSource?: ExtensionInstalledFrom
}

/** Where an installed extension came from, as `update` fetches it again. */
export interface ExtensionInstalledFrom {
  readonly kind: 'npm' | 'git' | 'zip' | 'folder'
  readonly source: string
  readonly pinned: boolean
}

export interface ExtensionDiscoveryRoot {
  readonly scope: ExtensionPackageScope
  readonly rootPath: string
}

export interface ExtensionDiscoveryOptions {
  readonly projectPath?: string | null
  readonly globalRootPath?: string | null
  readonly hostSdkVersion: string
}

export interface ExtensionLifecycleKey {
  readonly extensionId: string
  readonly scope: ExtensionPackageScope
}

/**
 * What OpenWaggle remembers about one found extension (ADR 0094). A found extension with no
 * record is on; installing is trusting, so there is no Trust, grant or approval state.
 */
export interface ExtensionLifecycleState extends ExtensionLifecycleKey {
  /** False only when the person turned the extension off. */
  readonly enabled: boolean
  /** The build input hash of the last automatic build, successful or not. */
  readonly builtInputHash: string | null
  readonly buildStatus: ExtensionBuildRunStatus
  readonly buildLog: string | null
  /** The content hash whose runtime failed to load; it is not loaded again until its files change. */
  readonly loadFailedContentHash: string | null
  readonly diagnostics: readonly ExtensionDiagnostic[]
  readonly installedAt: number
  readonly updatedAt: number
}

export interface ExtensionProjectOverrideKey extends ExtensionLifecycleKey {
  readonly projectPath: string
}

export interface ExtensionProjectOverrideState extends ExtensionProjectOverrideKey {
  readonly disabled: boolean
  readonly createdAt: number
  readonly updatedAt: number
}
