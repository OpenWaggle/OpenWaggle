import { OPENWAGGLE_EXTENSION_FRAME_PROTOCOL } from '@shared/constants/extension-frame'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import { INLINE_VISUALIZATION_PROTOCOL } from '@shared/constants/inline-visualization'
import { MCP_APP_FRAME_PROTOCOL } from '@shared/constants/mcp-app-frame'
import { SESSION_RESOURCE_PROTOCOL } from '@shared/constants/session-resource-protocol'
import { FAVICON_IMAGE_ORIGIN } from '@shared/utils/favicon'

const SECURITY_PREFERENCE_EXPECTATIONS = [
  { key: 'nodeIntegration', expected: false },
  { key: 'contextIsolation', expected: true },
  { key: 'sandbox', expected: true },
  { key: 'webSecurity', expected: true },
  { key: 'allowRunningInsecureContent', expected: false },
] as const

const DIRECTIVE_SEPARATOR = '; '
const VALUE_SEPARATOR = ' '
// Vite React injects a deterministic inline preamble script in dev.
// Allow only that exact script hash so dev boot works without enabling broad unsafe-inline.
const VITE_REACT_PREAMBLE_HASH = "'sha256-Z2/iFzh9VMlVkEOar1f/oSHWwQk3ve1qk/C2WdsC4Xk='" as const
const EXTENSION_RUNTIME_SCRIPT_SOURCE =
  `${OPENWAGGLE_EXTENSION.RUNTIME_MODULE_PROTOCOL.SCHEME}:` as const
const SCRIPT_SRC_VALUES = [
  "'self'",
  VITE_REACT_PREAMBLE_HASH,
  EXTENSION_RUNTIME_SCRIPT_SOURCE,
] as const
/**
 * WebAssembly compilation only; `eval` and inline scripts stay blocked. Since Electron 45 the page's
 * policy also governs its dedicated workers, and the syntax worker compiles Shiki's Oniguruma
 * engine for imported grammars that need it. `script-src-elem` governs script elements only, so it
 * does not take this keyword.
 */
const WASM_UNSAFE_EVAL = "'wasm-unsafe-eval'" as const
const STYLE_SRC_VALUES = ["'self'", "'unsafe-inline'"] as const
const SESSION_RESOURCE_IMAGE_SOURCE = `${SESSION_RESOURCE_PROTOCOL.SCHEME}:` as const
const IMG_SRC_VALUES = [
  "'self'",
  'data:',
  'blob:',
  SESSION_RESOURCE_IMAGE_SOURCE,
  FAVICON_IMAGE_ORIGIN,
] as const
const MEDIA_SRC_VALUES = ["'self'", 'blob:'] as const
const EXTENSION_FRAME_SOURCE = `${OPENWAGGLE_EXTENSION_FRAME_PROTOCOL.SCHEME}:` as const
const INLINE_VISUALIZATION_FRAME_SOURCE = `${INLINE_VISUALIZATION_PROTOCOL.SCHEME}:` as const
const MCP_APP_FRAME_SOURCE = `${MCP_APP_FRAME_PROTOCOL.SCHEME}:` as const
const FRAME_SRC_VALUES = [
  "'self'",
  'blob:',
  EXTENSION_FRAME_SOURCE,
  INLINE_VISUALIZATION_FRAME_SOURCE,
  MCP_APP_FRAME_SOURCE,
] as const
const CONNECT_SRC_VALUES = [
  "'self'",
  'ws://localhost:*',
  'http://localhost:*',
  'https://localhost:*',
  'wss://localhost:*',
  'https://api.github.com',
] as const

const CSP_DIRECTIVES = [
  ['default-src', ["'self'"]],
  ['script-src', [...SCRIPT_SRC_VALUES, WASM_UNSAFE_EVAL]],
  ['script-src-elem', SCRIPT_SRC_VALUES],
  ['style-src', STYLE_SRC_VALUES],
  ['img-src', IMG_SRC_VALUES],
  ['media-src', MEDIA_SRC_VALUES],
  ['frame-src', FRAME_SRC_VALUES],
  ['connect-src', CONNECT_SRC_VALUES],
] as const

type CspResponseHeaders = Record<string, string[] | string>

/** The security-relevant web preferences every app page must run with (ADR 0064). */
interface SecurityWebPreferences {
  readonly nodeIntegration?: boolean
  readonly contextIsolation?: boolean
  readonly sandbox?: boolean
  readonly webSecurity?: boolean
  readonly allowRunningInsecureContent?: boolean
}

export const SECURE_WEB_PREFERENCES: Required<SecurityWebPreferences> = {
  nodeIntegration: false,
  contextIsolation: true,
  sandbox: true,
  webSecurity: true,
  allowRunningInsecureContent: false,
}

interface HeadersReceivedDetails {
  readonly url: string
  readonly responseHeaders?: CspResponseHeaders
}

/** A web profile that lets main rewrite response headers (Electron's `session.webRequest`). */
interface SessionWithHeadersHandler {
  readonly webRequest: {
    onHeadersReceived(
      listener: (
        details: HeadersReceivedDetails,
        callback: (response: { responseHeaders?: CspResponseHeaders }) => void,
      ) => void,
    ): void
  }
}

const sessionCspInstallState = new WeakSet<SessionWithHeadersHandler>()

export function buildContentSecurityPolicy() {
  return CSP_DIRECTIVES.map(([name, values]) => `${name} ${values.join(VALUE_SEPARATOR)}`).join(
    DIRECTIVE_SEPARATOR,
  )
}

export const CONTENT_SECURITY_POLICY = buildContentSecurityPolicy()

export function applyContentSecurityPolicyHeader(responseHeaders: CspResponseHeaders | undefined) {
  return {
    ...responseHeaders,
    'Content-Security-Policy': [CONTENT_SECURITY_POLICY],
  } satisfies CspResponseHeaders
}

function hasProtocolManagedContentSecurityPolicy(url: string) {
  try {
    const requestProtocol = new URL(url).protocol
    return (
      requestProtocol === `${OPENWAGGLE_EXTENSION_FRAME_PROTOCOL.SCHEME}:` ||
      requestProtocol === `${INLINE_VISUALIZATION_PROTOCOL.SCHEME}:` ||
      requestProtocol === `${MCP_APP_FRAME_PROTOCOL.SCHEME}:`
    )
  } catch {
    return false
  }
}

export function isInlineVisualizationUrl(url: string | undefined) {
  if (!url) return false
  try {
    return new URL(url).protocol === `${INLINE_VISUALIZATION_PROTOCOL.SCHEME}:`
  } catch {
    return false
  }
}

function isHttpsUrl(url: string | undefined) {
  if (!url) return false
  try {
    return new URL(url).protocol === 'https:'
  } catch {
    return false
  }
}

/**
 * The visualization frame itself never navigates (ADR 0031). A frame inside it, which its content
 * policy limits to `https:` (ADR 0111), may load and navigate within itself: a navigation the
 * visualization starts in another frame is allowed only to an `https:` destination.
 */
export function shouldBlockInlineVisualizationFrameNavigation(input: {
  readonly isMainFrame: boolean
  readonly destinationUrl?: string
  readonly frameUrl?: string
  readonly frameIsVisualization?: boolean
  readonly initiatorUrl?: string
}) {
  if (input.isMainFrame) return false
  const currentVisualizationIsLeaving =
    isInlineVisualizationUrl(input.frameUrl) && input.frameUrl !== input.destinationUrl
  if (input.frameIsVisualization === true || currentVisualizationIsLeaving) return true
  if (!isInlineVisualizationUrl(input.initiatorUrl)) return false
  const isNestedFrameLoad = input.frameUrl !== undefined && isHttpsUrl(input.destinationUrl)
  return !isNestedFrameLoad
}

export function isMcpAppFrameUrl(url: string | undefined) {
  if (!url) return false
  try {
    return new URL(url).protocol === `${MCP_APP_FRAME_PROTOCOL.SCHEME}:`
  } catch {
    return false
  }
}

/**
 * An MCP App frame stays on the document the Host served it (ADR 0053): navigating it elsewhere
 * would replace the App, and the policy built for it, with any page. Same-document navigations
 * (hash, history) are the App's own. Frames an App opens itself are its `frameDomains`, which its
 * policy already limits, so they are not blocked here.
 */
export function shouldBlockMcpAppFrameNavigation(input: {
  readonly isMainFrame: boolean
  readonly isSameDocument: boolean
  readonly destinationUrl?: string
  readonly frameUrl?: string
  readonly frameIsMcpApp?: boolean
}) {
  if (input.isMainFrame || input.isSameDocument) return false
  const isApp = input.frameIsMcpApp === true || isMcpAppFrameUrl(input.frameUrl)
  return isApp && input.destinationUrl !== input.frameUrl
}

export function shouldBlockInlineVisualizationDocumentRequest(input: {
  readonly resourceType: string
  readonly requestUrl: string
  readonly frameUrl?: string
}) {
  return (
    input.resourceType === 'subFrame' &&
    isInlineVisualizationUrl(input.frameUrl) &&
    input.requestUrl !== input.frameUrl &&
    !isHttpsUrl(input.requestUrl)
  )
}

export function assertSecureWebPreferences(preferences: SecurityWebPreferences) {
  for (const expectation of SECURITY_PREFERENCE_EXPECTATIONS) {
    const actualValue = preferences[expectation.key]
    if (actualValue !== expectation.expected) {
      throw new Error(
        `Insecure BrowserWindow webPreferences: "${expectation.key}" must be ${String(expectation.expected)}, received ${String(actualValue)}.`,
      )
    }
  }
}

export function installCspHeaders(session: SessionWithHeadersHandler) {
  if (sessionCspInstallState.has(session)) {
    return
  }

  session.webRequest.onHeadersReceived((details, callback) => {
    if (hasProtocolManagedContentSecurityPolicy(details.url)) {
      const { responseHeaders } = details
      callback(responseHeaders === undefined ? {} : { responseHeaders })
      return
    }

    callback({
      responseHeaders: applyContentSecurityPolicyHeader(details.responseHeaders),
    })
  })
  sessionCspInstallState.add(session)
}
