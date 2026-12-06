/**
 * The web search fork's place in a built app. The main build keeps `@openwaggle/web-access` and the
 * HTML and Markdown readers it brings (3.0 MB) out of the main bundle, which the desktop app,
 * the Session Host and every CLI command read and compile at startup, and emits them to this file
 * beside it (scripts/vite/main-lazy-modules.ts). The process that loads a Session's extensions
 * requires it then (web-access-module.ts).
 *
 * The build scripts import this module, so it imports nothing of the fork.
 */
export const WEB_ACCESS_MODULE_FILE_NAME = 'web-access-module.js'

/**
 * The packages the fork imports that the main process already has. The emitted file bundles none
 * of them: the main bundle hands it its own Pi and TypeBox when it loads the file, and the undici
 * it loads from its own file beside it (src/main/adapters/undici/undici.ts) when the fork first
 * imports undici, so a process has one Pi runtime, one TypeBox and one undici.
 * `@earendil-works/pi-tui` is not among them: the app does not depend on it by name, so the file
 * bundles the three exports the fork's terminal renderers use.
 */
export const WEB_ACCESS_PEER_PACKAGES = [
  '@earendil-works/pi-ai',
  '@earendil-works/pi-ai/compat',
  '@earendil-works/pi-coding-agent',
  'typebox',
  'undici',
] as const

export type WebAccessPeerPackage = (typeof WEB_ACCESS_PEER_PACKAGES)[number]

/** Each peer package's module, as the main bundle imported it. */
export type WebAccessPeers = Readonly<Record<WebAccessPeerPackage, object>>
