import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import type { ExtensionInstallScope } from '@shared/types/extension-install'

/**
 * The key of a package's note link Allows in `extensionOpenUrlSchemesAllowed` (Q53, ADR 0097): its
 * scope and its ID. A project's `.openwaggle/extensions` package may share its ID with a global
 * one, and both are installed, listed and removed apart (`findPackage` matches ID and scope), so an
 * Allow given to one never covers the other: a cloned repository cannot bring a package that
 * inherits the Allows of a global extension with the same ID. The ID comes last because it never
 * holds a colon, while a project path may (`C:\…`).
 */
export function noteLinkAllowKey(extensionId: string, scope: ExtensionInstallScope) {
  return scope.kind === OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND
    ? `${OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND}:${scope.projectPath}:${extensionId}`
    : `${OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND}:${extensionId}`
}
