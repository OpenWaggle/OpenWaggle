import type { SchemaType } from '@shared/schema'
import type {
  extensionInstallInputSchema,
  extensionInstallScopeSchema,
  extensionListInstalledInputSchema,
  extensionUninstallInputSchema,
  extensionUpdateInputSchema,
} from '@shared/schemas/extension-install'

/** Where an installed extension came from (issue #671, ADR 0095). */
export type ExtensionInstallSourceKind = 'npm' | 'git' | 'zip' | 'folder'

export type ExtensionInstallScope = SchemaType<typeof extensionInstallScopeSchema>
export type ExtensionInstallInput = SchemaType<typeof extensionInstallInputSchema>
export type ExtensionUpdateInput = SchemaType<typeof extensionUpdateInputSchema>
export type ExtensionUninstallInput = SchemaType<typeof extensionUninstallInputSchema>
export type ExtensionListInstalledInput = SchemaType<typeof extensionListInstalledInputSchema>

/** The source an install was made from, kept so `update` can fetch it again. */
export interface ExtensionInstallSourceView {
  readonly kind: ExtensionInstallSourceKind
  /** The source as it was given, for npm and git; the absolute file or folder for zip and folder. */
  readonly source: string
  /** An exact npm version or a git ref: `update` keeps it. */
  readonly pinned: boolean
}

export interface InstalledExtensionView {
  readonly id: string
  readonly name: string | null
  readonly version: string | null
  readonly scope: ExtensionInstallScope
  /** Where it runs from: the copy in the scope's extension folder, or the linked folder. */
  readonly packagePath: string
  /** Null for a package placed in the extension folder by hand. */
  readonly source: ExtensionInstallSourceView | null
  /**
   * The browsable address of the repository it lives in, as recorded when it was installed: git's
   * clone URL, else package.json `repository`. Null when the source named none or it was placed
   * by hand.
   */
  readonly repository: string | null
  /** False only when the person turned it off. */
  readonly enabled: boolean
}

export interface ExtensionInstallResult {
  readonly extension: InstalledExtensionView
  /** The version it replaced, when the id was already installed in the scope. */
  readonly replacedVersion: string | null
  readonly replaced: boolean
}

export type ExtensionUpdateStatus = 'updated' | 'unchanged' | 'pinned' | 'linked' | 'failed'

export interface ExtensionUpdateEntry {
  readonly id: string
  readonly status: ExtensionUpdateStatus
  readonly fromVersion: string | null
  readonly toVersion: string | null
  readonly source: ExtensionInstallSourceView
  readonly message?: string
}

export interface ExtensionUpdateResult {
  readonly scope: ExtensionInstallScope
  readonly extensions: readonly ExtensionUpdateEntry[]
}

export interface ExtensionUninstallResult {
  readonly id: string
  readonly scope: ExtensionInstallScope
  /** `unlinked` for a folder install: only the link is dropped and the folder stays. */
  readonly removal: 'deleted' | 'unlinked'
  readonly packagePath: string
}

export interface ExtensionListInstalledResult {
  readonly scope: ExtensionInstallScope
  readonly extensions: readonly InstalledExtensionView[]
}
