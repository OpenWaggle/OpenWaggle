import {
  INLINE_VISUALIZATION_PROTOCOL,
  MAX_INLINE_VISUALIZATION_PATH_LENGTH,
  MAX_INLINE_VISUALIZATION_STATE_BYTES,
} from '@shared/constants/inline-visualization'
import { SessionId } from '@shared/types/brand'
import type {
  InlineVisualizationFrameRegisterInput,
  InlineVisualizationFrameUnregisterInput,
  InlineVisualizationReadResult,
} from '@shared/types/inline-visualization'
import { inlineVisualizationFrameUrl } from '@shared/utils/inline-visualization'
import { readInlineVisualizationSource } from './application/inline-visualization-source-service'
import { trustedOrigins } from './desktop-shell/trusted-origins'
import baseStyles from './inline-visualization-assets/base.css.raw?raw'
import hostStyles from './inline-visualization-assets/host.css.raw?raw'
import { hostRuntimeAsset } from './inline-visualization-assets/host-runtime-asset'
import { VISUALIZATION_CONTENT_SECURITY_POLICY } from './inline-visualization-content-security-policy'
import { loadLucideRuntimeAsset } from './inline-visualization-assets/lucide-runtime'
import { createLogger } from './logger'
import { describeError } from './error-description'
import { reportError } from './error-reporting'
import { rememberInlineVisualizationSource } from './inline-visualization-outcome'

const logger = createLogger('main/inline-visualization-protocol')

const TEXT_HTML_CONTENT_TYPE = 'text/html; charset=utf-8'
const JAVASCRIPT_CONTENT_TYPE = 'text/javascript; charset=utf-8'
const CSS_CONTENT_TYPE = 'text/css; charset=utf-8'
const HTTP_NOT_FOUND_STATUS = 404
const MAX_SESSION_ID_LENGTH = 256
const FRAME_HOST_PATTERN =
  /^frame-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const FRAME_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const STATIC_ASSET_HOST = 'assets'
const LUCIDE_RUNTIME_PATH_PREFIX = '/lucide-'
const HOST_RUNTIME_PATH_PREFIX = '/host-runtime-'

/** Content-addressed, so the frame may cache it for good: `.../lucide-<sha256 prefix>.js`. */
function lucideRuntimeUrl(digest: string) {
  return `${INLINE_VISUALIZATION_PROTOCOL.SCHEME}://${STATIC_ASSET_HOST}${LUCIDE_RUNTIME_PATH_PREFIX}${digest}.js`
}

/** Content-addressed like Lucide's: `.../host-runtime-<sha256 prefix>.js`. */
function hostRuntimeUrl() {
  return `${INLINE_VISUALIZATION_PROTOCOL.SCHEME}://${STATIC_ASSET_HOST}${HOST_RUNTIME_PATH_PREFIX}${hostRuntimeAsset().digest}.js`
}

/**
 * Loads the host runtime by URL from the head, before the fragment, so it runs before fragment
 * code. Its values are data on the script element, never spliced into its code.
 */
function hostRuntimeScript(lucideDigest: string) {
  const lucideUrl = escapeHtmlAttribute(lucideRuntimeUrl(lucideDigest))
  return `<script src="${hostRuntimeUrl()}" ${INLINE_VISUALIZATION_PROTOCOL.LUCIDE_RUNTIME_ATTRIBUTE}="${lucideUrl}"></script>`
}
const HOST_STYLES = `<style>${hostStyles}</style>`

interface InlineVisualizationProtocolDependencies {
  readonly readSource?: (input: {
    readonly sessionId: SessionId
    readonly sourcePath: string
  }) => Promise<InlineVisualizationReadResult>
}

let inlineVisualizationProtocolRegistered = false
let registrationSequence = 0

interface RegisteredInlineVisualizationFrame {
  readonly registrationId: string
  readonly ownerId: number
  readonly reducedMotion: boolean
  readonly restoredStateJson: string | null
  readonly sessionId: SessionId
  readonly sourcePath: string
}

/** What registration throws for a restored state over the limit: a page's doing, not a defect. */
export const RESTORED_STATE_REFUSAL = 'Invalid visualization restored state'

const registeredFrames = new Map<string, RegisteredInlineVisualizationFrame>()

function serializedRestoredState(state: InlineVisualizationFrameRegisterInput['restoredState']) {
  if (state === undefined || state === null) return null
  const serialized = JSON.stringify(state)
  if (Buffer.byteLength(serialized, 'utf8') > MAX_INLINE_VISUALIZATION_STATE_BYTES) {
    throw new Error(RESTORED_STATE_REFUSAL)
  }
  return serialized
}

export function registerInlineVisualizationFrame(
  input: InlineVisualizationFrameRegisterInput,
  ownerId: number,
) {
  if (!FRAME_ID_PATTERN.test(input.frameId)) throw new Error('Invalid visualization frame id')
  if (!input.sessionId || input.sessionId.length > MAX_SESSION_ID_LENGTH) {
    throw new Error('Invalid visualization session id')
  }
  if (!input.sourcePath || input.sourcePath.length > MAX_INLINE_VISUALIZATION_PATH_LENGTH) {
    throw new Error('Invalid visualization source path')
  }
  const restoredStateJson = serializedRestoredState(input.restoredState)
  registrationSequence += 1
  const frameHost = `${INLINE_VISUALIZATION_PROTOCOL.FRAME_HOST_PREFIX}${input.frameId}`
  if (registeredFrames.has(frameHost)) {
    throw new Error('Visualization frame id is already registered')
  }
  const registrationId = `visualization-frame-registration-${String(registrationSequence)}`
  registeredFrames.set(frameHost, {
    registrationId,
    ownerId,
    reducedMotion: input.reducedMotion,
    restoredStateJson,
    sessionId: SessionId(input.sessionId),
    sourcePath: input.sourcePath,
  })
  return {
    frameUrl: inlineVisualizationFrameUrl(input.frameId),
    registrationId,
  }
}

export function unregisterInlineVisualizationFrame(
  input: InlineVisualizationFrameUnregisterInput,
  ownerId: number,
) {
  const frameHost = `${INLINE_VISUALIZATION_PROTOCOL.FRAME_HOST_PREFIX}${input.frameId}`
  const registration = registeredFrames.get(frameHost)
  if (registration?.registrationId === input.registrationId && registration.ownerId === ownerId) {
    registeredFrames.delete(frameHost)
  }
}

export function unregisterInlineVisualizationFramesForOwner(ownerId: number) {
  for (const [frameHost, registration] of registeredFrames) {
    if (registration.ownerId === ownerId) registeredFrames.delete(frameHost)
  }
}

function parseVisualizationRequest(requestUrl: string) {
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

/** Only the exact runtime URLs: a query or hash makes it another request. */
function isHostRuntimeRequest(requestUrl: string) {
  return new URL(requestUrl).href === hostRuntimeUrl()
}

function isLucideRuntimeRequest(requestUrl: string, lucideDigest: string) {
  return new URL(requestUrl).href === lucideRuntimeUrl(lucideDigest)
}

function isRegisteredAssetRequest(requestUrl: string) {
  return registeredFrames.has(new URL(requestUrl).host)
}

function isBaseStyleRequest(requestUrl: string) {
  const url = new URL(requestUrl)
  return (
    url.protocol === `${INLINE_VISUALIZATION_PROTOCOL.SCHEME}:` &&
    FRAME_HOST_PATTERN.test(url.host) &&
    url.pathname === INLINE_VISUALIZATION_PROTOCOL.BASE_STYLE_PATH &&
    url.search.length === 0
  )
}

function escapeHtmlAttribute(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

function visualizationDocument(
  frameHost: string,
  contents: string,
  reducedMotion: boolean,
  options: {
    readonly lucideDigest: string
    readonly errorReason?: string
    readonly restoredStateJson?: string | null
  },
) {
  const { lucideDigest, errorReason, restoredStateJson } = options
  const frameOrigin = `${INLINE_VISUALIZATION_PROTOCOL.SCHEME}://${frameHost}`
  const baseStyleUrl = `${frameOrigin}${INLINE_VISUALIZATION_PROTOCOL.BASE_STYLE_PATH}`
  const errorMetadata = errorReason
    ? `<meta name="openwaggle-visualization-error" content="${escapeHtmlAttribute(errorReason)}">`
    : ''
  // The runtime reads this before fragment scripts run, so a reloaded frame can restore choices.
  const stateMetadata = restoredStateJson
    ? `<meta name="openwaggle-visualization-state" content="${escapeHtmlAttribute(restoredStateJson)}">`
    : ''
  const motionAttribute = reducedMotion ? ' data-motion="reduced"' : ''
  return `<!doctype html><html${motionAttribute}><head><meta charset="utf-8">${errorMetadata}${stateMetadata}<link rel="stylesheet" href="${baseStyleUrl}">${HOST_STYLES}${hostRuntimeScript(lucideDigest)}</head><body>${contents}</body></html>`
}

function visualizationResponse(document: string) {
  return new Response(document, {
    headers: {
      'content-type': TEXT_HTML_CONTENT_TYPE,
      'content-security-policy': VISUALIZATION_CONTENT_SECURITY_POLICY,
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      'x-dns-prefetch-control': 'off',
      'permissions-policy':
        'accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=(), serial=(), hid=(), clipboard-read=(), clipboard-write=()',
      'cache-control': 'no-store',
    },
  })
}

/** A content-addressed asset: its URL changes with its content, so it can be cached forever. */
function immutableAssetResponse(body: string, contentType: string) {
  return new Response(body, {
    headers: {
      'content-type': contentType,
      'cache-control': 'public, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
    },
  })
}

function notFoundResponse() {
  return new Response(null, { status: HTTP_NOT_FOUND_STATUS })
}

async function defaultReadSource(input: {
  readonly sessionId: SessionId
  readonly sourcePath: string
}) {
  const { runGuiEffect } = await import('./gui-runtime')
  return runGuiEffect(readInlineVisualizationSource(input))
}

export function inlineVisualizationUrl(frameId: string) {
  return inlineVisualizationFrameUrl(frameId)
}

export function registerInlineVisualizationProtocolOnce(
  dependencies: InlineVisualizationProtocolDependencies = {},
) {
  if (inlineVisualizationProtocolRegistered) return
  inlineVisualizationProtocolRegistered = true
  const readSource = dependencies.readSource ?? defaultReadSource

  trustedOrigins.serve('inline-visualization', async (request) => {
    try {
      if (isBaseStyleRequest(request.url)) {
        if (!isRegisteredAssetRequest(request.url)) return notFoundResponse()
        return immutableAssetResponse(baseStyles, CSS_CONTENT_TYPE)
      }
      if (isHostRuntimeRequest(request.url)) {
        return immutableAssetResponse(hostRuntimeAsset().source, JAVASCRIPT_CONTENT_TYPE)
      }
      // Read from Lucide's package on the first request, not at startup (lucide-runtime.ts).
      const lucide = await loadLucideRuntimeAsset()
      if (isLucideRuntimeRequest(request.url, lucide.digest)) {
        return immutableAssetResponse(lucide.source, JAVASCRIPT_CONTENT_TYPE)
      }
      const input = parseVisualizationRequest(request.url)
      if (!input) return notFoundResponse()
      const registration = registeredFrames.get(input.frameHost)
      if (!registration) return notFoundResponse()
      const result = await readSource({
        sessionId: registration.sessionId,
        sourcePath: registration.sourcePath,
      })
      if (result.status !== 'loaded') {
        return visualizationResponse(
          visualizationDocument(
            input.frameHost,
            '<div class="card" role="alert">This visualization is unavailable.</div>',
            registration.reducedMotion,
            { lucideDigest: lucide.digest, errorReason: result.reason },
          ),
        )
      }
      rememberInlineVisualizationSource({
        sessionId: registration.sessionId,
        sourcePath: registration.sourcePath,
        contents: result.contents,
      })
      return visualizationResponse(
        visualizationDocument(input.frameHost, result.contents, registration.reducedMotion, {
          lucideDigest: lucide.digest,
          restoredStateJson: registration.restoredStateJson,
        }),
      )
    } catch (error) {
      logger.error('Inline visualization request failed', {
        url: request.url,
        ...describeError(error),
      })
      // The handler is OpenWaggle's own code, but its error can name a path or a Session: a fixed
      // message goes to Sentry, never the error (ADR 0111).
      reportError(new Error('Inline visualization request failed'), 'application')
      return notFoundResponse()
    }
  })
}
