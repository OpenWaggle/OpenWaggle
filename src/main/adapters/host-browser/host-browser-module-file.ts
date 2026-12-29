/**
 * The Session Host browser's place in a built app (ADR 0094). The headless browser that serves the
 * agent's browser tools with no desktop app connected, its download through playwright-core's
 * installer, and `openwaggle browser setup` are code no process needs at startup, and most never
 * need. The main build keeps them out of the main bundle, which the desktop app, the Session Host
 * and every CLI command read and compile at startup, and emits them to this file beside it
 * (scripts/vite/host-browser-lazy-module.ts). The first browser tool call with no app connected, or
 * `openwaggle browser`, requires it (host-browser-module.ts).
 *
 * The build scripts import this module, so it imports nothing.
 */

/**
 * The main bundle's source modules the browser module imports, by their path from the checkout.
 * The emitted file holds none of them: the main bundle hands its own over when it loads the file,
 * so a process has one refused-action error class, one notices service, one logger and one set of
 * browser preview helpers, whichever code uses them.
 */
export const HOST_BROWSER_PEER_SOURCES = [
  'src/main/adapters/browser-preview/browser-preview-agent-expression.ts',
  'src/main/adapters/browser-preview/browser-preview-automation-page-functions.ts',
  'src/main/adapters/browser-preview/browser-preview-automation-page-inputs.ts',
  'src/main/adapters/browser-preview/browser-preview-automation-page-results.ts',
  'src/main/adapters/browser-preview/browser-preview-automation-validation.ts',
  'src/main/adapters/browser-preview/browser-preview-automation-effects.ts',
  'src/main/adapters/host-browser/host-browser-install-paths.ts',
  'src/main/adapters/platform/hashing.ts',
  'src/main/adapters/platform/package-resolution.ts',
  'src/main/cli-error.ts',
  'src/main/host-shell/child-runtime.ts',
  'src/main/env.ts',
  'src/main/inline-visualization-frame-document.ts',
  'src/main/platform/dns-lookup.ts',
  'src/main/platform/local-network-request-check.ts',
  'src/main/logger.ts',
  'src/main/ports/browser-preview-automation-service.ts',
  'src/main/utils/asar-unpacked-path.ts',
  'src/shared/types/browser-preview-automation.ts',
  'src/shared/utils/inline-visualization.ts',
  'src/shared/utils/local-network-address.ts',
] as const

/** The packages the browser module imports that the main bundle holds. */
export const HOST_BROWSER_PEER_PACKAGES = [
  '@effect/platform-node/NodeSocket',
  'effect/Deferred',
  'effect/Effect',
  'effect/Exit',
  'effect/FileSystem',
  'effect/Option',
  'effect/Path',
  'effect/Scope',
  'effect/Semaphore',
  'effect/Stream',
  'effect/process/ChildProcess',
  'effect/process/ChildProcessSpawner',
] as const

/** Installed packages the browser module loads from `node_modules` when it runs. */
export const HOST_BROWSER_EXTERNAL_PACKAGES = ['playwright-core'] as const

export type HostBrowserPeer =
  | (typeof HOST_BROWSER_PEER_SOURCES)[number]
  | (typeof HOST_BROWSER_PEER_PACKAGES)[number]

/** Each peer's module, as the main bundle imported it. */
export type HostBrowserPeers = Readonly<Record<HostBrowserPeer, object>>
