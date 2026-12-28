/**
 * The place of Pi's terminal UI and CLI in a built app. pi-coding-agent's index re-exports them
 * (`main`, `InteractiveMode`, the UI components an extension may import) and Pi hands that index
 * to the extensions it loads, so the main bundle, which the desktop app, the Session Host and
 * every CLI command read and compile at startup, held all of it: about 560 KB OpenWaggle never
 * runs. The main build emits those modules to this file beside the main bundle
 * (scripts/vite/pi-interactive-lazy-module.ts), and the process that first reads one of those
 * exports requires it then (pi-coding-agent-module.ts).
 *
 * The build scripts import this module, so it imports nothing of Pi.
 */
export const PI_INTERACTIVE_MODULE_FILE_NAME = 'pi-interactive-module.js'

/**
 * The packages Pi's terminal UI imports that the main bundle holds too, as Pi names them. The
 * emitted file bundles none of them: it reads each from the main bundle when it first imports it
 * (`PiInteractivePeers`), so a process has one Pi runtime, one theme and one of each package.
 */
export const PI_INTERACTIVE_PEER_PACKAGES = [
  '@earendil-works/pi-ai',
  '@earendil-works/pi-ai/api/llama-cpp-classify.lazy',
  '@earendil-works/pi-ai/api/typesafe-system-one.lazy',
  '@earendil-works/pi-ai/compat',
  '@earendil-works/pi-ai/providers/preferred',
  '@earendil-works/pi-ai/providers/radius-config',
  '@earendil-works/pi-ai/utils/sse',
  '@earendil-works/pi-mcp',
  '@earendil-works/pi-tui',
  'chalk',
  'proper-lockfile',
  'semver',
  'typebox',
  'typebox/compile',
] as const

/** How the emitted file names a module of Pi's own that the main bundle keeps. */
export function piInteractivePeerFile(file: string) {
  return `@earendil-works/pi-coding-agent/dist/${file}`
}
