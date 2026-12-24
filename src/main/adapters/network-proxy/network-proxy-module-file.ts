/**
 * The network proxy module's place in a built app (ADR 0107). Applying a proxy (resolving it,
 * undici's proxy agent, Electron's session rules) and Settings > Connections > Network proxy's
 * reads and writes are code a process needs only once a proxy is set, or Settings shows it. The
 * main build keeps them out of the main bundle, which the desktop app, the Session Host and every
 * CLI command read and compile at startup, and emits them to this file beside it
 * (scripts/vite/network-proxy-lazy-module.ts). network-proxy-module.ts requires it.
 *
 * The build scripts import this module, so it imports nothing.
 */
export const NETWORK_PROXY_MODULE_FILE_NAME = 'network-proxy-module.js'

/**
 * The main bundle's source modules the network proxy module imports, by their path from the
 * checkout. The emitted file holds none of them: the main bundle hands its own over when it loads
 * the file, so a process has one record of what was written into its environment, one logger and
 * one undici (`check:main-bundle` fails the file if it holds any module a main chunk holds).
 */
export const NETWORK_PROXY_PEER_SOURCES = [
  'src/main/adapters/pi/pi-http-proxy-setting.ts',
  'src/main/adapters/undici/undici.ts',
  'src/main/host-proxy-environment.ts',
  'src/main/logger.ts',
] as const

export type NetworkProxyPeer = (typeof NETWORK_PROXY_PEER_SOURCES)[number]

/** Each peer's module, as the main bundle imported it. */
export type NetworkProxyPeers = Readonly<Record<NetworkProxyPeer, object>>
