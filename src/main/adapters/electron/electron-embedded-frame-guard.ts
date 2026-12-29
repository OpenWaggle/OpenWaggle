import { type Session, type WebContents, type WebFrameMain, webFrameMain } from 'electron'
import {
  isInlineVisualizationUrl,
  isMcpAppFrameUrl,
  shouldBlockInlineVisualizationDocumentRequest,
  shouldBlockInlineVisualizationFrameNavigation,
  shouldBlockMcpAppFrameNavigation,
} from '../../security/web-security-policy'
import { shouldBlockSessionResourceRequest } from '../../session-resource-protocol'
import { createLocalNetworkRequestCheck } from '../../platform/local-network-request-check'

interface WindowGuardState {
  readonly webContents: WebContents
  readonly visualizationFrames: ReadonlySet<string>
  readonly pruneDetachedFrames: () => void
}

interface SessionGuardState {
  readonly reachesLocalNetwork: ReturnType<typeof createLocalNetworkRequestCheck>
  readonly windows: Set<WindowGuardState>
}

const guardedSessions = new WeakMap<Session, SessionGuardState>()

function frameKey(frame: WebFrameMain) {
  return `${String(frame.processId)}:${frame.frameToken}`
}

function hasTrackedVisualizationFrame(windows: ReadonlySet<WindowGuardState>, key: string) {
  for (const entry of windows) {
    if (!entry.webContents.isDestroyed() && entry.visualizationFrames.has(key)) return true
  }
  return false
}

/**
 * Whether a request comes from an inline visualization frame or any frame nested inside one:
 * the frame, or one of its ancestors, is a tracked visualization frame or reads as one by URL.
 */
function isFromVisualizationTree(
  frame: WebFrameMain | null | undefined,
  windows: ReadonlySet<WindowGuardState>,
) {
  for (let current = frame; current; current = current.parent) {
    if (
      isInlineVisualizationUrl(current.url) ||
      hasTrackedVisualizationFrame(windows, frameKey(current))
    ) {
      return true
    }
  }
  return false
}

const WEB_SOCKET_PAGE_PROTOCOLS: Readonly<Record<string, string>> = {
  'ws:': 'http:',
  'wss:': 'https:',
}

/** `ws:` and `wss:` belong to the page origin of `http:` and `https:` (a dev server's HMR socket). */
function pageProtocolOf(protocol: string) {
  return WEB_SOCKET_PAGE_PROTOCOLS[protocol] ?? protocol
}

/**
 * Whether a request goes to the app's own origin: the app document's scheme and host, or the dev
 * server's host with its HMR socket. A destroyed page, a page with no URL and a URL that does not
 * parse have no origin.
 */
function isAppOriginRequest(webContents: WebContents, requestUrl: string) {
  if (webContents.isDestroyed()) return false
  try {
    const app = new URL(webContents.getURL())
    const request = new URL(requestUrl)
    return (
      app.host !== '' &&
      pageProtocolOf(request.protocol) === pageProtocolOf(app.protocol) &&
      request.host === app.host
    )
  } catch {
    // A URL that does not parse names no origin, so nothing is exempt.
    return false
  }
}

function hasLiveVisualizationFrame(windows: ReadonlySet<WindowGuardState>) {
  for (const entry of windows) {
    if (entry.webContents.isDestroyed()) continue
    entry.pruneDetachedFrames()
    if (entry.visualizationFrames.size > 0) return true
  }
  return false
}

function isLiveAppOriginRequest(windows: ReadonlySet<WindowGuardState>, requestUrl: string) {
  for (const entry of windows) {
    if (isAppOriginRequest(entry.webContents, requestUrl)) return true
  }
  return false
}

function ensureSessionRequestGuard(session: Session) {
  const existing = guardedSessions.get(session)
  if (existing) return existing
  const state: SessionGuardState = {
    reachesLocalNetwork: createLocalNetworkRequestCheck(),
    windows: new Set(),
  }
  guardedSessions.set(session, state)
  // Electron keeps one `onBeforeRequest` listener per session: install once per Session so
  // main and pop-out windows sharing `session.defaultSession` never overwrite each other.
  session.webRequest.onBeforeRequest((details, callback) => {
    const blockedByPolicy =
      shouldBlockSessionResourceRequest({
        url: details.url,
        ownerId: details.webContentsId,
        frameUrl: details.frame?.url,
        isMainFrame: details.frame?.parent === null,
      }) ||
      shouldBlockInlineVisualizationDocumentRequest({
        resourceType: details.resourceType,
        requestUrl: details.url,
        ...(details.frame ? { frameUrl: details.frame.url } : {}),
      })
    if (blockedByPolicy) {
      callback({ cancel: true })
      return
    }
    // Electron 45 attributes a dedicated worker's requests to a frame, but a request with none
    // (a shared or service worker's) cannot be tied to a visualization: while any live window in
    // the session shows one, it fails closed, except for a live app window's own origin.
    const isFrameless = !details.frame
    const checked = isFrameless
      ? hasLiveVisualizationFrame(state.windows) &&
        !isLiveAppOriginRequest(state.windows, details.url)
      : isFromVisualizationTree(details.frame, state.windows)
    if (!checked) {
      callback({ cancel: false })
      return
    }
    // The content policy opens the public web to the frame; a local address is refused here, after
    // resolving the name. Nothing is logged per request.
    void state.reachesLocalNetwork(details.url).then((cancel) => callback({ cancel }))
  })
  return state
}

export function installInlineVisualizationNavigationGuard(webContents: WebContents) {
  const visualizationFrames = new Set<string>()
  /** Frames that loaded an MCP App document; they may not be navigated off it (ADR 0053). */
  const mcpAppFrames = new Set<string>()
  const pruneDetachedFrames = () => {
    const activeFrames = new Set((webContents.mainFrame?.framesInSubtree ?? []).map(frameKey))
    for (const frames of [visualizationFrames, mcpAppFrames]) {
      for (const key of frames) {
        if (!activeFrames.has(key)) frames.delete(key)
      }
    }
  }
  const sessionGuard = ensureSessionRequestGuard(webContents.session)
  const windowState: WindowGuardState = { webContents, visualizationFrames, pruneDetachedFrames }
  sessionGuard.windows.add(windowState)
  webContents.once('destroyed', () => {
    sessionGuard.windows.delete(windowState)
    visualizationFrames.clear()
    mcpAppFrames.clear()
  })
  webContents.on(
    'did-frame-navigate',
    (_event, url, _responseCode, _statusText, isMainFrame, processId, routingId) => {
      pruneDetachedFrames()
      if (isMainFrame) return
      const frames = isInlineVisualizationUrl(url)
        ? visualizationFrames
        : isMcpAppFrameUrl(url)
          ? mcpAppFrames
          : null
      if (!frames) return
      const frame = webFrameMain.fromId(processId, routingId)
      if (frame) frames.add(frameKey(frame))
    },
  )
  webContents.on('will-frame-navigate', (event) => {
    pruneDetachedFrames()
    const shouldBlock = shouldBlockInlineVisualizationFrameNavigation({
      isMainFrame: event.isMainFrame,
      destinationUrl: event.url,
      ...(event.frame ? { frameUrl: event.frame.url } : {}),
      frameIsVisualization: event.frame ? visualizationFrames.has(frameKey(event.frame)) : false,
      ...(event.initiator ? { initiatorUrl: event.initiator.url } : {}),
    })
    const leavesMcpApp = shouldBlockMcpAppFrameNavigation({
      isMainFrame: event.isMainFrame,
      isSameDocument: event.isSameDocument,
      destinationUrl: event.url,
      ...(event.frame ? { frameUrl: event.frame.url } : {}),
      frameIsMcpApp: event.frame ? mcpAppFrames.has(frameKey(event.frame)) : false,
    })
    if (shouldBlock || leavesMcpApp) event.preventDefault()
  })
}
