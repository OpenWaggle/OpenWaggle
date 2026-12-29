import { INLINE_VISUALIZATION_PROTOCOL } from '@shared/constants/inline-visualization'

const HOST_ASSET_SOURCE = `${INLINE_VISUALIZATION_PROTOCOL.SCHEME}:`
/** The public web: `https:` loads from any origin, plain `http:` stays closed (ADR 0111). */
const PUBLIC_WEB_SOURCE = 'https:'
const LOCAL_RESOURCE_SOURCES = ['blob:', 'data:'] as const
const SCRIPT_SOURCES = [
  "'unsafe-inline'",
  "'unsafe-eval'",
  "'wasm-unsafe-eval'",
  HOST_ASSET_SOURCE,
  ...LOCAL_RESOURCE_SOURCES,
  PUBLIC_WEB_SOURCE,
] as const
const STYLE_SOURCES = [
  "'unsafe-inline'",
  HOST_ASSET_SOURCE,
  ...LOCAL_RESOURCE_SOURCES,
  PUBLIC_WEB_SOURCE,
] as const
const IMAGE_SOURCES = ['data:', 'blob:', PUBLIC_WEB_SOURCE] as const
const CONNECT_SOURCES = [PUBLIC_WEB_SOURCE, 'wss:', ...LOCAL_RESOURCE_SOURCES] as const
const WORKER_SOURCES = [PUBLIC_WEB_SOURCE, 'blob:'] as const

/**
 * The inline visualization frame's policy (ADR 0111): scripts, styles, images, fonts and media
 * from the frame itself, the host's assets (`openwaggle-visualization:`), `blob:`/`data:` and any
 * `https:` origin; `fetch`, XHR and EventSource to `https:` and WebSocket to `wss:`; workers from
 * `https:` and `blob:`; embedded frames from `https:`. Plain `http:` and `ws:`, plugins, a `<base>`
 * and form submission stay closed. The request guard (`electron-embedded-frame-guard.ts`) refuses
 * what this policy lets through when it names the person's computer or local network.
 */
export const VISUALIZATION_CONTENT_SECURITY_POLICY = [
  `default-src 'none'`,
  `script-src ${SCRIPT_SOURCES.join(' ')}`,
  `script-src-elem ${SCRIPT_SOURCES.join(' ')}`,
  `style-src ${STYLE_SOURCES.join(' ')}`,
  `img-src ${IMAGE_SOURCES.join(' ')}`,
  `font-src ${LOCAL_RESOURCE_SOURCES.join(' ')} ${PUBLIC_WEB_SOURCE}`,
  `media-src ${[...LOCAL_RESOURCE_SOURCES, PUBLIC_WEB_SOURCE].join(' ')}`,
  `connect-src ${CONNECT_SOURCES.join(' ')}`,
  `worker-src ${WORKER_SOURCES.join(' ')}`,
  `frame-src ${PUBLIC_WEB_SOURCE}`,
  `object-src 'none'`,
  `base-uri 'none'`,
  `form-action 'none'`,
].join('; ')
