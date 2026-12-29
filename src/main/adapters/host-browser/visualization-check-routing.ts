import {
  baseStyleAsset,
  hostRuntimeScriptAsset,
  hostRuntimeUrl,
  immutableAssetHeaders,
  lucideRuntimeUrl,
  type VisualizationFrameOrigins,
  visualizationContentSecurityPolicyFor,
  visualizationDocument,
  visualizationDocumentHeaders,
} from '../../inline-visualization-frame-document'
import {
  CHECK_ASSETS_ORIGIN,
  CHECK_FRAME_SUFFIX,
  CHECK_HOST_SCRIPT_URL,
  CHECK_PAGE_ORIGIN,
  checkFrameOrigin,
  checkHostPage,
  checkHostScriptSource,
} from './visualization-check-host-page'
import type { VisualizationCheckAppearance } from '@shared/types/inline-visualization-check'

/** A response the check serves itself, in the shape Playwright's `route.fulfill` takes. */
export interface CheckServedResponse {
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
  readonly body: string
}

export interface CheckServedSite {
  readonly frameId: string
  readonly appearance: VisualizationCheckAppearance
  /** The fragment, or the text the frame shows in its place. */
  readonly contents: string
  readonly lucide: { readonly body: string; readonly digest: string }
  readonly unresponsiveMs?: number
  readonly heartbeatMs?: number
  readonly loadCapMs?: number
}

const NOT_FOUND: CheckServedResponse = { status: 404, headers: {}, body: '' }
const HTML_HEADERS = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }

/**
 * The content policy the transcript frame runs under (ADR 0111), with its `openwaggle-visualization:`
 * source naming the origins this check serves the frame's own files from: a browser outside the
 * app has no such scheme.
 */
export function checkContentSecurityPolicy(frameId: string) {
  return visualizationContentSecurityPolicyFor(
    `${CHECK_ASSETS_ORIGIN} ${checkFrameOrigin(frameId)}`,
  )
}

function frameOrigins(frameId: string) {
  return {
    frame: checkFrameOrigin(frameId),
    assets: CHECK_ASSETS_ORIGIN,
  } satisfies VisualizationFrameOrigins
}

function pageResponse(site: CheckServedSite, path: string) {
  if (path === '/') {
    return {
      status: 200,
      headers: HTML_HEADERS,
      body: checkHostPage({
        frameId: site.frameId,
        appearance: site.appearance,
        ...(site.unresponsiveMs === undefined ? {} : { unresponsiveMs: site.unresponsiveMs }),
        ...(site.heartbeatMs === undefined ? {} : { heartbeatMs: site.heartbeatMs }),
        ...(site.loadCapMs === undefined ? {} : { loadCapMs: site.loadCapMs }),
      }),
    } satisfies CheckServedResponse
  }
  if (`${CHECK_PAGE_ORIGIN}${path}` === CHECK_HOST_SCRIPT_URL) {
    return {
      status: 200,
      headers: { 'content-type': 'text/javascript; charset=utf-8' },
      body: checkHostScriptSource(),
    } satisfies CheckServedResponse
  }
  return NOT_FOUND
}

function frameResponse(site: CheckServedSite, path: string) {
  if (path === '/document') {
    return {
      status: 200,
      headers: {
        ...visualizationDocumentHeaders(checkContentSecurityPolicy(site.frameId)),
      },
      body: visualizationDocument(frameOrigins(site.frameId), site.contents, false, {
        lucideDigest: site.lucide.digest,
      }),
    } satisfies CheckServedResponse
  }
  if (path === '/base.css') {
    const asset = baseStyleAsset()
    return {
      status: 200,
      headers: immutableAssetHeaders(asset.contentType),
      body: asset.body,
    } satisfies CheckServedResponse
  }
  return NOT_FOUND
}

function assetResponse(site: CheckServedSite, url: string) {
  if (url === hostRuntimeUrl(CHECK_ASSETS_ORIGIN)) {
    const asset = hostRuntimeScriptAsset()
    return {
      status: 200,
      headers: immutableAssetHeaders(asset.contentType),
      body: asset.body,
    } satisfies CheckServedResponse
  }
  if (url === lucideRuntimeUrl(CHECK_ASSETS_ORIGIN, site.lucide.digest)) {
    return {
      status: 200,
      headers: immutableAssetHeaders('text/javascript; charset=utf-8'),
      body: site.lucide.body,
    } satisfies CheckServedResponse
  }
  return NOT_FOUND
}

/**
 * What the check serves for a URL on its fake origins, or null for any other URL, which is the
 * public web. A URL of the fake origins that is no file of the check is a 404, as in the app.
 */
export function serveCheckRequest(site: CheckServedSite, requestUrl: string) {
  const url = new URL(requestUrl)
  if (url.origin === CHECK_PAGE_ORIGIN) return pageResponse(site, url.pathname)
  if (url.origin === checkFrameOrigin(site.frameId)) {
    return url.search === '' ? frameResponse(site, url.pathname) : NOT_FOUND
  }
  if (url.origin === CHECK_ASSETS_ORIGIN) return assetResponse(site, requestUrl)
  return url.hostname.endsWith(`.${CHECK_FRAME_SUFFIX}`) ? NOT_FOUND : null
}
