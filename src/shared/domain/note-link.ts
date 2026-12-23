import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import type { ExtensionInstallScope } from '@shared/types/extension-install'

/**
 * Note link rules both sides share (Q53, ADR 0097): the key an extension package's Allows are kept
 * under, and the characters a note link may not hold. One module, so the Host's startup loads one.
 */

/** The last C0 control code, then space: a URL parser strips or encodes them. */
const LAST_SPACE_OR_CONTROL_CODE = 0x20
const DELETE_CODE = 0x7f

/**
 * Whether a note link holds a C0 control character, a space or DEL anywhere. A URL parser strips
 * or encodes some of them, so such a link is refused rather than repaired (Q53).
 */
export function hasUnsafeNoteUrlCharacter(url: string) {
  for (let index = 0; index < url.length; index += 1) {
    const code = url.charCodeAt(index)
    if (code <= LAST_SPACE_OR_CONTROL_CODE || code === DELETE_CODE) return true
  }
  return false
}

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
