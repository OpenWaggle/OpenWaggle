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
import {
  baseStyleAsset,
  FRAME_ID_PATTERN,
  hostRuntimeScriptAsset,
  immutableAssetHeaders,
  isBaseStyleRequest,
  isHostRuntimeRequest,
  isLucideRuntimeRequest,
  lucideRuntimeScriptAsset,
  parseVisualizationRequest,
  protocolFrameOrigins,
  UNAVAILABLE_VISUALIZATION_CONTENTS,
  visualizationDocument,
  visualizationDocumentHeaders,
} from './inline-visualization-frame-document'
import { createLogger } from './logger'
import { describeError } from './error-description'
import { reportError } from './error-reporting'
import { rememberInlineVisualizationSource } from './inline-visualization-outcome'

const logger = createLogger('main/inline-visualization-protocol')

const HTTP_NOT_FOUND_STATUS = 404
const MAX_SESSION_ID_LENGTH = 256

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

function isRegisteredAssetRequest(requestUrl: string) {
  return registeredFrames.has(new URL(requestUrl).host)
}

function visualizationResponse(document: string) {
  return new Response(document, { headers: visualizationDocumentHeaders() })
}

function immutableAssetResponse(asset: { readonly body: string; readonly contentType: string }) {
  return new Response(asset.body, { headers: immutableAssetHeaders(asset.contentType) })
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
        return immutableAssetResponse(baseStyleAsset())
      }
      if (isHostRuntimeRequest(request.url)) {
        return immutableAssetResponse(hostRuntimeScriptAsset())
      }
      // Read from Lucide's package on the first request, not at startup (lucide-runtime.ts).
      const lucide = await lucideRuntimeScriptAsset()
      if (isLucideRuntimeRequest(request.url, lucide.digest)) {
        return immutableAssetResponse(lucide)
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
            protocolFrameOrigins(input.frameHost),
            UNAVAILABLE_VISUALIZATION_CONTENTS,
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
        visualizationDocument(
          protocolFrameOrigins(input.frameHost),
          result.contents,
          registration.reducedMotion,
          { lucideDigest: lucide.digest, restoredStateJson: registration.restoredStateJson },
        ),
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
