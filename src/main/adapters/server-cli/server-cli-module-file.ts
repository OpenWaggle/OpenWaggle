/**
 * The server CLI commands' place in a built app (ADR 0095): `openwaggle setup`,
 * `openwaggle uninstall`, `openwaggle providers`, and the standalone build's `openwaggle update`. No process needs them at startup, so the
 * main build emits them into this file beside the main bundle (`scripts/vite/server-cli-lazy-module.ts`).
 *
 * Build scripts import this module, so it imports nothing.
 */
export const SERVER_CLI_MODULE_FILE_NAME = 'server-cli-module.js'

export const SERVER_CLI_PEER_SOURCES = [
  'src/main/adapters/pi/pi-provider-cli.ts',
  'src/main/adapters/platform/hashing.ts',
  'src/main/adapters/platform/platform-info.ts',
  'src/main/adapters/terminal-io/terminal-io.ts',
  'src/main/application-cli-arguments.ts',
  'src/main/cli-error.ts',
  'src/main/cli-stdout.ts',
  'src/main/command-cli-option-contract.ts',
  'src/main/env.ts',
  'src/main/host-cli.ts',
  'src/main/host-main-file.ts',
  'src/main/host-shell/app-paths.ts',
  'src/main/host-update-prompt.ts',
  'src/main/local-session-cli-client.ts',
  'src/main/mcp-cli-arguments.ts',
  'src/main/platform/platform-services.ts',
  'src/main/release-versions.ts',
  'src/main/services/cli-shim-content.ts',
  'src/main/session-host/local-session-client.ts',
  'src/main/sessions-cli-output.ts',
  'src/main/status-cli.ts',
  'src/shared/types/local-update.ts',
  'src/shared/types/update-channel.ts',
] as const

export const SERVER_CLI_PEER_PACKAGES = [
  'effect/Effect',
  'effect/FileSystem',
  'effect/Path',
  'effect/Stream',
  'effect/process/ChildProcess',
  'effect/process/ChildProcessSpawner',
] as const

export type ServerCliPeer =
  | (typeof SERVER_CLI_PEER_SOURCES)[number]
  | (typeof SERVER_CLI_PEER_PACKAGES)[number]

export type ServerCliPeers = Readonly<Record<ServerCliPeer, object>>
