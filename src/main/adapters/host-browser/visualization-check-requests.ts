import type { InlineVisualizationFrameError } from '@shared/types/inline-visualization'
import type { BrowserContext, Page, Route, WebSocketRoute } from 'playwright-core'
import {
  followCheckedRequest,
  fulfilledCheckResponse,
  localNetworkRefusalOf,
  parseRequestUrl,
  type RoutedRequestsInput,
  schemeRefusalOf,
} from './visualization-check-redirects'
import { type CheckServedSite, serveCheckRequest } from './visualization-check-routing'

/** What the page's own requests tell the check: how many are in flight, and which failed. */
export type RequestWatch = ReturnType<typeof watchRequests>

const HTTP_ERROR_STATUS = 400
const WS_POLICY_VIOLATION_CODE = 1008
const ALLOWED_INLINE_PROTOCOLS = new Set(['data:', 'blob:'])
const HTTP_PROTOCOLS = new Set(['http:', 'https:'])
const FETCH_LIKE_RESOURCES = new Set(['fetch', 'xhr', 'font', 'media', 'eventsource', 'websocket'])

function isScriptOrStylesheet(type: string): type is 'script' | 'stylesheet' {
  return type === 'script' || type === 'stylesheet'
}

function resourceLoadFailureOf(type: 'script' | 'stylesheet', url: string) {
  const tag = type === 'script' ? 'script' : 'link'
  return {
    kind: 'load-failed',
    phase: 'load',
    errorType: 'unknown',
    message: `Failed to load ${tag}: ${url}`,
    url,
  } satisfies InlineVisualizationFrameError
}

function requestFailureOf(url: string, reason: string) {
  return {
    kind: 'load-failed',
    phase: 'load',
    errorType: 'unknown',
    message: `Failed to fetch: ${url} (${reason})`,
    url,
  } satisfies InlineVisualizationFrameError
}

/** What the page's own requests tell the check: how many are in flight, and which failed. */
export function watchRequests(page: Page) {
  const errors: InlineVisualizationFrameError[] = []
  const state = { inFlight: 0, lastActivityAt: Date.now(), errors }
  const touch = () => {
    state.lastActivityAt = Date.now()
  }
  page.on('request', () => {
    state.inFlight += 1
    touch()
  })
  page.on('requestfinished', () => {
    state.inFlight = Math.max(0, state.inFlight - 1)
    touch()
  })
  page.on('requestfailed', (request) => {
    state.inFlight = Math.max(0, state.inFlight - 1)
    touch()
    const type = request.resourceType()
    const reason = request.failure()?.errorText ?? 'failed'
    if (isScriptOrStylesheet(type)) {
      if (!reason.includes('ERR_ABORTED') && !reason.includes('ERR_BLOCKED_BY_CSP')) {
        state.errors.push(resourceLoadFailureOf(type, request.url()))
      }
      return
    }
    // A request the check refused itself is already an error of its own.
    if (FETCH_LIKE_RESOURCES.has(type) && !reason.includes('BLOCKED_BY_CLIENT')) {
      state.errors.push(requestFailureOf(request.url(), reason))
    }
  })
  page.on('response', (response) => {
    if (response.status() < HTTP_ERROR_STATUS) return
    const type = response.request().resourceType()
    if (isScriptOrStylesheet(type)) {
      state.errors.push(resourceLoadFailureOf(type, response.url()))
      return
    }
    if (FETCH_LIKE_RESOURCES.has(type)) {
      state.errors.push(requestFailureOf(response.url(), `HTTP ${String(response.status())}`))
    }
  })
  return state
}

async function handleHttpRoute(
  context: BrowserContext,
  route: Route,
  input: RoutedRequestsInput,
  site: CheckServedSite,
  refusals: InlineVisualizationFrameError[],
) {
  const url = route.request().url()
  try {
    const served = serveCheckRequest(site, url)
    if (served !== null) {
      await route.fulfill(fulfilledCheckResponse(served))
      return
    }
    const parsed = parseRequestUrl(url)
    if (parsed === null) {
      await route.abort('blockedbyclient')
      return
    }
    if (ALLOWED_INLINE_PROTOCOLS.has(parsed.protocol)) {
      await route.continue()
      return
    }
    if (!HTTP_PROTOCOLS.has(parsed.protocol)) {
      await route.abort('blockedbyclient')
      return
    }
    if (await input.reachesLocalNetwork(url)) {
      refusals.push(localNetworkRefusalOf(url))
      await route.abort('blockedbyclient')
      return
    }
    if (parsed.protocol !== 'https:') {
      refusals.push(schemeRefusalOf(url, parsed.protocol, 'https:'))
      await route.abort('blockedbyclient')
      return
    }
    if (input.answerPublicRequest !== undefined) {
      await followCheckedRequest(context, route, input, refusals)
      return
    }
    // Real-network requests are validated at every hop (including 3xx redirects and DNS) by the
    // context's loopback CONNECT proxy, so Chromium can follow valid https: redirects natively
    // without losing the post-redirect URL for relative ESM imports.
    await route.continue()
  } catch {
    // The page was closed while the request was answered; nothing is waiting for it.
  }
}

async function handleWebSocketRoute(
  ws: WebSocketRoute,
  input: RoutedRequestsInput,
  refusals: InlineVisualizationFrameError[],
) {
  const url = ws.url()
  try {
    const parsed = parseRequestUrl(url)
    if (parsed === null) {
      await ws.close({ code: WS_POLICY_VIOLATION_CODE, reason: 'Invalid WebSocket URL' })
      return
    }
    if (await input.reachesLocalNetwork(url)) {
      refusals.push(localNetworkRefusalOf(url))
      await ws.close({ code: WS_POLICY_VIOLATION_CODE, reason: 'Local network WebSocket refused' })
      return
    }
    if (parsed.protocol !== 'wss:') {
      refusals.push(schemeRefusalOf(url, parsed.protocol, 'wss:'))
      await ws.close({ code: WS_POLICY_VIOLATION_CODE, reason: 'Insecure WebSocket refused' })
      return
    }
    ws.connectToServer()
  } catch {
    // The page was closed while the WebSocket was handled.
  }
}

export async function routeRequests(
  context: BrowserContext,
  input: RoutedRequestsInput,
  site: CheckServedSite,
) {
  const refusals: InlineVisualizationFrameError[] = []
  await context.route(/.*/, (route) => handleHttpRoute(context, route, input, site, refusals))
  await context.routeWebSocket(/.*/, (ws) => handleWebSocketRoute(ws, input, refusals))
  return refusals
}
