import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import type { DiscoveredExtensionPackage, ExtensionLifecycleState } from './types'

/** The state of a found extension OpenWaggle holds no record for: on, never built (ADR 0096). */
export function defaultExtensionLifecycleState(
  extensionPackage: Pick<DiscoveredExtensionPackage, 'id' | 'scope'>,
  now: number,
) {
  const state: ExtensionLifecycleState = {
    extensionId: extensionPackage.id,
    scope: extensionPackage.scope,
    enabled: true,
    builtInputHash: null,
    buildStatus: OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS.NOT_RUN,
    buildLog: null,
    loadFailedContentHash: null,
    diagnostics: [],
    installedAt: now,
    updatedAt: now,
  }
  return state
}
