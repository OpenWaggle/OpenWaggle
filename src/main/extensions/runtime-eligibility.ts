import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import type { DiscoveredExtensionPackage, ExtensionLifecycleState } from './types'

/*
 * Whether a found extension runs (ADR 0095). Installing an extension is trusting it: a found
 * extension is on unless the person turned it off, in OpenWaggle or for one project. What still
 * keeps it from running is the package itself: an invalid manifest, an incompatible SDK range,
 * an error diagnostic, a local build that has not succeeded for its current sources, or a
 * runtime that failed to load these exact files.
 */

function hasErrorDiagnostics(extensionPackage: DiscoveredExtensionPackage) {
  return extensionPackage.diagnostics.some((diagnostic) => diagnostic.severity === 'error')
}

/** A found extension with no lifecycle record is on. */
export function isExtensionTurnedOn(lifecycle: ExtensionLifecycleState | null) {
  return lifecycle?.enabled ?? true
}

/** Whether a package that must be built locally was built from its current sources. */
export function isExtensionBuildReady(input: {
  readonly extensionPackage: DiscoveredExtensionPackage
  readonly lifecycle: ExtensionLifecycleState | null
}) {
  if (input.extensionPackage.buildPlan?.buildRequired !== true) {
    return true
  }

  return (
    input.extensionPackage.buildPlan.inputHash !== null &&
    input.lifecycle?.builtInputHash === input.extensionPackage.buildPlan.inputHash &&
    input.lifecycle.buildStatus === OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS.SUCCEEDED
  )
}

/** Whether the build for the package's current sources still has to run. */
export function isExtensionBuildPending(input: {
  readonly extensionPackage: DiscoveredExtensionPackage
  readonly lifecycle: ExtensionLifecycleState | null
}) {
  const buildPlan = input.extensionPackage.buildPlan
  return (
    buildPlan?.buildRequired === true &&
    buildPlan.command !== null &&
    buildPlan.inputHash !== null &&
    input.lifecycle?.builtInputHash !== buildPlan.inputHash
  )
}

/** Whether the package's current files are the ones that failed to load. */
export function hasRuntimeLoadFailure(input: {
  readonly extensionPackage: DiscoveredExtensionPackage
  readonly lifecycle: ExtensionLifecycleState | null
}) {
  return (
    input.extensionPackage.contentHash !== null &&
    input.lifecycle?.loadFailedContentHash === input.extensionPackage.contentHash
  )
}

/** Whether the package's current files can run, whatever the person chose. */
export function isExtensionPackageRunnable(input: {
  readonly extensionPackage: DiscoveredExtensionPackage
  readonly lifecycle: ExtensionLifecycleState | null
}) {
  return (
    input.extensionPackage.manifest !== null &&
    input.extensionPackage.contentHash !== null &&
    input.extensionPackage.sdkCompatibility?.compatible === true &&
    isExtensionBuildReady(input) &&
    !hasRuntimeLoadFailure(input) &&
    !hasErrorDiagnostics(input.extensionPackage)
  )
}

export function isExtensionRuntimeEnabled(input: {
  readonly extensionPackage: DiscoveredExtensionPackage
  readonly lifecycle: ExtensionLifecycleState | null
  readonly projectOverride: { readonly disabled: boolean } | null
}) {
  return (
    isExtensionTurnedOn(input.lifecycle) &&
    input.projectOverride?.disabled !== true &&
    isExtensionPackageRunnable(input)
  )
}
