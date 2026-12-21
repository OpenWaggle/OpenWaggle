import type { ExtensionPackageSummary } from '@shared/types/extensions'

export interface ExtensionPackageCardActions {
  readonly onSetEnabled: (enabled: boolean) => void
  readonly onSetProjectDisabled: (projectPath: string, disabled: boolean) => void
  readonly onRemove: () => void
}

export function packageTitle(extensionPackage: ExtensionPackageSummary) {
  return extensionPackage.manifest?.name ?? extensionPackage.id
}

export function visiblePackageDiagnostics(extensionPackage: ExtensionPackageSummary) {
  return [...extensionPackage.diagnostics, ...extensionPackage.lifecycle.diagnostics]
}
