import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import { formatErrorMessage } from '@shared/utils/node-error'
import { hasRuntimeLoadFailure } from './runtime-eligibility'
import type {
  DiscoveredExtensionPackage,
  ExtensionDiagnostic,
  ExtensionLifecycleState,
} from './types'

function runtimeLoadFailedDiagnostic(input: {
  readonly extensionPackage: DiscoveredExtensionPackage
  readonly error: unknown
}) {
  return {
    severity: 'error',
    code: OPENWAGGLE_EXTENSION.DIAGNOSTIC.CODE.RUNTIME_LOAD_FAILED,
    message: `Extension runtime loading failed, so it does not run until its files change: ${formatErrorMessage(input.error)}`,
    path: input.extensionPackage.packagePath,
  } satisfies ExtensionDiagnostic
}

function withoutPreviousRuntimeLoadFailures(diagnostics: readonly ExtensionDiagnostic[]) {
  return diagnostics.filter(
    (diagnostic) => diagnostic.code !== OPENWAGGLE_EXTENSION.DIAGNOSTIC.CODE.RUNTIME_LOAD_FAILED,
  ) satisfies readonly ExtensionDiagnostic[]
}

/**
 * Marks the package's current files as failed to load. The person's on/off choice is kept: the
 * extension loads again once its files change, or when the person turns it off and on.
 */
export function applyRuntimeLoadFailureToLifecycle(input: {
  readonly extensionPackage: DiscoveredExtensionPackage
  readonly lifecycle: ExtensionLifecycleState
  readonly error: unknown
  readonly now: number
}) {
  const state: ExtensionLifecycleState = {
    ...input.lifecycle,
    loadFailedContentHash: input.extensionPackage.contentHash,
    diagnostics: [
      ...withoutPreviousRuntimeLoadFailures(input.lifecycle.diagnostics),
      runtimeLoadFailedDiagnostic(input),
    ],
    updatedAt: input.now,
  }
  return state
}

/**
 * The lifecycle diagnostics that still describe the package's current files. A load failure is
 * dropped once the files changed (`loadFailedContentHash` no longer matches), because those files
 * run again by themselves and the old error no longer applies.
 */
export function currentLifecycleDiagnostics(input: {
  readonly extensionPackage: DiscoveredExtensionPackage
  readonly lifecycle: ExtensionLifecycleState | null
}) {
  const diagnostics = input.lifecycle?.diagnostics ?? []
  return hasRuntimeLoadFailure(input)
    ? diagnostics
    : withoutPreviousRuntimeLoadFailures(diagnostics)
}
