import type { ExtensionPackageSummary } from '@shared/types/extensions'

export function packageTitle(extensionPackage: ExtensionPackageSummary) {
  return extensionPackage.manifest?.name ?? extensionPackage.id
}

export function visiblePackageDiagnostics(extensionPackage: ExtensionPackageSummary) {
  return [...extensionPackage.diagnostics, ...extensionPackage.lifecycle.diagnostics]
}
