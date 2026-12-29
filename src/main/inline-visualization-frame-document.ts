/**
 * The inline visualization frame's document, headers and assets, with no Electron import (ADRs
 * 0079, 0090, 0111). The desktop app serves them from its `openwaggle-visualization:` protocol
 * (inline-visualization-protocol.ts) and the Session Host's Visualization check serves the same
 * bytes from routed requests on a fake origin (adapters/host-browser/visualization-check-*.ts),
 * so a check renders exactly the document the person's window would.
 */
import { INLINE_VISUALIZATION_PROTOCOL } from '@shared/constants/inline-visualization'
import baseStyles from './inline-visualization-assets/base.css.raw?raw'
import hostStyles from './inline-visualization-assets/host.css.raw?raw'
import { hostRuntimeAsset } from './inline-visualization-assets/host-runtime-asset'
import { loadLucideRuntimeAsset } from './inline-visualization-assets/lucide-runtime'
import { VISUALIZATION_CONTENT_SECURITY_POLICY } from './inline-visualization-content-security-policy'

export const TEXT_HTML_CONTENT_TYPE = 'text/html; charset=utf-8'
export const JAVASCRIPT_CONTENT_TYPE = 'text/javascript; charset=utf-8'
export const CSS_CONTENT_TYPE = 'text/css; charset=utf-8'
export const FRAME_HOST_PATTERN =
  /^frame-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
export const FRAME_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const STATIC_ASSET_HOST = 'assets'
const LUCIDE_RUNTIME_PATH_PREFIX = '/lucide-'
const HOST_RUNTIME_PATH_PREFIX = '/host-runtime-'
const HOST_STYLES = `<style>${hostStyles}</style>`

/** The origins a document names its own assets by: the frame's, and the host assets'. */
export interface VisualizationFrameOrigins {
  readonly frame: string
  readonly assets: string
}

/** The desktop protocol's origins for one frame host (`frame-<uuid>`). */
export function protocolFrameOrigins(frameHost: string) {
  const scheme = `${INLINE_VISUALIZATION_PROTOCOL.SCHEME}://`
  return {
    frame: `${scheme}${frameHost}`,
    assets: `${scheme}${STATIC_ASSET_HOST}`,
  } satisfies VisualizationFrameOrigins
}

/** Content-addressed, so the frame may cache it for good: `.../lucide-<sha256 prefix>.js`. */
export function lucideRuntimeUrl(assetsOrigin: string, digest: string) {
  return `${assetsOrigin}${LUCIDE_RUNTIME_PATH_PREFIX}${digest}.js`
}

/** Content-addressed like Lucide's: `.../host-runtime-<sha256 prefix>.js`. */
export function hostRuntimeUrl(assetsOrigin: string) {
  return `${assetsOrigin}${HOST_RUNTIME_PATH_PREFIX}${hostRuntimeAsset().digest}.js`
}

export function baseStyleUrl(frameOrigin: string) {
  return `${frameOrigin}${INLINE_VISUALIZATION_PROTOCOL.BASE_STYLE_PATH}`
}

export function escapeHtmlAttribute(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

/**
 * Loads the host runtime by URL from the head, before the fragment, so it runs before fragment
 * code. Its values are data on the script element, never spliced into its code.
 */
function hostRuntimeScript(assetsOrigin: string, lucideDigest: string) {
  const lucideUrl = escapeHtmlAttribute(lucideRuntimeUrl(assetsOrigin, lucideDigest))
  return `<script src="${hostRuntimeUrl(assetsOrigin)}" ${INLINE_VISUALIZATION_PROTOCOL.LUCIDE_RUNTIME_ATTRIBUTE}="${lucideUrl}"></script>`
}

export function visualizationDocument(
  origins: VisualizationFrameOrigins,
  contents: string,
  reducedMotion: boolean,
  options: {
    readonly lucideDigest: string
    readonly errorReason?: string
    readonly restoredStateJson?: string | null
  },
) {
  const { lucideDigest, errorReason, restoredStateJson } = options
  const errorMetadata = errorReason
    ? `<meta name="openwaggle-visualization-error" content="${escapeHtmlAttribute(errorReason)}">`
    : ''
  // The runtime reads this before fragment scripts run, so a reloaded frame can restore choices.
  const stateMetadata = restoredStateJson
    ? `<meta name="openwaggle-visualization-state" content="${escapeHtmlAttribute(restoredStateJson)}">`
    : ''
  const motionAttribute = reducedMotion ? ' data-motion="reduced"' : ''
  return `<!doctype html><html${motionAttribute}><head><meta charset="utf-8">${errorMetadata}${stateMetadata}<link rel="stylesheet" href="${baseStyleUrl(origins.frame)}">${HOST_STYLES}${hostRuntimeScript(origins.assets, lucideDigest)}</head><body>${contents}</body></html>`
}

/**
 * How many lines the document puts before the fragment. An error the frame reports at line N of
 * the document is at line N minus this of the file the agent wrote.
 */
export function visualizationDocumentContentLineOffset() {
  const marker = '\u0000'
  const document = visualizationDocument(protocolFrameOrigins('frame'), marker, false, {
    lucideDigest: 'digest',
  })
  return document.slice(0, document.indexOf(marker)).split('\n').length - 1
}

/** The headers of the frame document; `csp` defaults to the policy the transcript frame runs under. */
export function visualizationDocumentHeaders(csp: string = VISUALIZATION_CONTENT_SECURITY_POLICY) {
  return {
    'content-type': TEXT_HTML_CONTENT_TYPE,
    'content-security-policy': csp,
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    'x-dns-prefetch-control': 'off',
    'permissions-policy':
      'accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=(), serial=(), hid=(), clipboard-read=(), clipboard-write=()',
    'cache-control': 'no-store',
  } as const satisfies Readonly<Record<string, string>>
}

/**
 * The frame's policy with the `openwaggle-visualization:` source replaced by `hostAssetSources`:
 * a browser outside the desktop app (the Host's Visualization check) has no such scheme, so it
 * names the origins it serves the frame's own files from. Everything else is the same policy.
 */
export function visualizationContentSecurityPolicyFor(hostAssetSources: string) {
  return VISUALIZATION_CONTENT_SECURITY_POLICY.replaceAll(
    `${INLINE_VISUALIZATION_PROTOCOL.SCHEME}:`,
    hostAssetSources,
  )
}

/** A content-addressed asset: its URL changes with its content, so it can be cached forever. */
export function immutableAssetHeaders(contentType: string) {
  return {
    'content-type': contentType,
    'cache-control': 'public, max-age=31536000, immutable',
    'x-content-type-options': 'nosniff',
  } as const satisfies Readonly<Record<string, string>>
}

/** The shared base stylesheet every frame links. */
export function baseStyleAsset() {
  return { body: baseStyles, contentType: CSS_CONTENT_TYPE }
}

/** The host runtime script every frame loads first. */
export function hostRuntimeScriptAsset() {
  return { body: hostRuntimeAsset().source, contentType: JAVASCRIPT_CONTENT_TYPE }
}

/** Lucide's runtime and its digest, read from the package on first use (lucide-runtime.ts). */
export async function lucideRuntimeScriptAsset() {
  const lucide = await loadLucideRuntimeAsset()
  return { body: lucide.source, digest: lucide.digest, contentType: JAVASCRIPT_CONTENT_TYPE }
}

/** What a frame shows in place of a source that could not be read. */
export const UNAVAILABLE_VISUALIZATION_CONTENTS =
  '<div class="card" role="alert">This visualization is unavailable.</div>'

/** The desktop protocol's frame requests, by the exact URLs the document names. */
export function parseVisualizationRequest(requestUrl: string) {
  const url = new URL(requestUrl)
  if (
    url.protocol !== `${INLINE_VISUALIZATION_PROTOCOL.SCHEME}:` ||
    !FRAME_HOST_PATTERN.test(url.host) ||
    url.pathname !== INLINE_VISUALIZATION_PROTOCOL.DOCUMENT_PATH ||
    url.username.length > 0 ||
    url.password.length > 0 ||
    url.search.length > 0 ||
    url.hash.length > 0
  ) {
    return null
  }
  return { frameHost: url.host }
}

const PROTOCOL_ASSETS_ORIGIN = protocolFrameOrigins('').assets

/** Only the exact runtime URLs: a query or hash makes it another request. */
export function isHostRuntimeRequest(requestUrl: string) {
  return new URL(requestUrl).href === hostRuntimeUrl(PROTOCOL_ASSETS_ORIGIN)
}

export function isLucideRuntimeRequest(requestUrl: string, lucideDigest: string) {
  return new URL(requestUrl).href === lucideRuntimeUrl(PROTOCOL_ASSETS_ORIGIN, lucideDigest)
}

export function isBaseStyleRequest(requestUrl: string) {
  const url = new URL(requestUrl)
  return (
    url.protocol === `${INLINE_VISUALIZATION_PROTOCOL.SCHEME}:` &&
    FRAME_HOST_PATTERN.test(url.host) &&
    url.pathname === INLINE_VISUALIZATION_PROTOCOL.BASE_STYLE_PATH &&
    url.search.length === 0
  )
}
