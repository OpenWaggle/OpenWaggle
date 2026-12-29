import * as Layer from 'effect/Layer'
import { FilesystemDocsBundleLive } from './adapters/filesystem-docs-bundle-service'
import { FilesystemInlineVisualizationLive } from './adapters/filesystem-inline-visualization-service'
import { InlineVisualizationCheckLive } from './application/inline-visualization-check'
import { HostPiAgentKernelLive } from './mcp-runtime-layers'
import type { SessionRepository } from './ports/session-repository'
import { ActionKernelServicesLive } from './runtime-action-services'
import { DesktopServicesLive, HostHeadlessBrowserLive } from './runtime-desktop-services'
import { ExtensionRuntimeSelectionLive } from './runtime-extension-selection'
import { SettingsService } from './services/settings-service'

/**
 * The agent kernel and the Visualization check it serves to the agent (ADR 0111), on the Host's
 * one headless browser. The runtime merges `check` into its services as well, so the Host's
 * automatic check reaches the same instance the kernel's `visualize_preview` tool uses.
 */
export function makeAgentKernelServicesLive<E, R>(
  sessionRepository: Layer.Layer<SessionRepository, E, R>,
) {
  const check = InlineVisualizationCheckLive.pipe(
    Layer.provide(
      Layer.mergeAll(HostHeadlessBrowserLive, FilesystemInlineVisualizationLive, sessionRepository),
    ),
  )
  const kernel = HostPiAgentKernelLive.pipe(
    Layer.provide(
      Layer.mergeAll(
        ExtensionRuntimeSelectionLive,
        ActionKernelServicesLive,
        FilesystemInlineVisualizationLive,
        FilesystemDocsBundleLive,
        DesktopServicesLive,
        check,
        SettingsService.Live,
      ),
    ),
  )
  return { check, kernel }
}
