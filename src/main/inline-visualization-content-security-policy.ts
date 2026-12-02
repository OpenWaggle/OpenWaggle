import { INLINE_VISUALIZATION_PROTOCOL } from '@shared/constants/inline-visualization'

const CDN_SOURCES = [
  'https://cdnjs.cloudflare.com',
  'https://cdn.jsdelivr.net',
  'https://esm.sh',
  'https://fonts.bunny.net',
  'https://fonts.googleapis.com',
  'https://fonts.gstatic.com',
  'https://unpkg.com',
] as const
const LOCAL_RESOURCE_SOURCES = ['blob:', 'data:'] as const
const SCRIPT_SOURCES = [
  "'unsafe-inline'",
  "'unsafe-eval'",
  "'wasm-unsafe-eval'",
  `${INLINE_VISUALIZATION_PROTOCOL.SCHEME}:`,
  ...LOCAL_RESOURCE_SOURCES,
  ...CDN_SOURCES,
] as const
const STYLE_SOURCES = [
  "'unsafe-inline'",
  `${INLINE_VISUALIZATION_PROTOCOL.SCHEME}:`,
  ...LOCAL_RESOURCE_SOURCES,
  ...CDN_SOURCES,
] as const
const IMAGE_SOURCES = ['data:', 'blob:', ...CDN_SOURCES] as const

/**
 * The inline visualization frame's policy: scripts from the frame itself, the host's assets
 * (`openwaggle-visualization:`), `blob:`/`data:` and the documented CDNs; no workers, frames,
 * forms or network connections.
 */
export const VISUALIZATION_CONTENT_SECURITY_POLICY = [
  `default-src 'none'`,
  `script-src ${SCRIPT_SOURCES.join(' ')}`,
  `script-src-elem ${SCRIPT_SOURCES.join(' ')}`,
  `style-src ${STYLE_SOURCES.join(' ')}`,
  `img-src ${IMAGE_SOURCES.join(' ')}`,
  `font-src ${LOCAL_RESOURCE_SOURCES.join(' ')} ${CDN_SOURCES.join(' ')}`,
  `media-src data: blob: ${CDN_SOURCES.join(' ')}`,
  'connect-src blob: data:',
  `worker-src 'none'`,
  `child-src 'none'`,
  `frame-src 'none'`,
  `object-src 'none'`,
  `base-uri 'none'`,
  `form-action 'none'`,
].join('; ')
