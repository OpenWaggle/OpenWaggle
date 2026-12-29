import { type WebContents, type WebFrameMain, webFrameMain } from 'electron'
import {
  isInlineVisualizationUrl,
  isMcpAppFrameUrl,
  shouldBlockInlineVisualizationDocumentRequest,
  shouldBlockInlineVisualizationFrameNavigation,
  shouldBlockMcpAppFrameNavigation,
} from '../../security/web-security-policy'
import { shouldBlockSessionResourceRequest } from '../../session-resource-protocol'
import { createLocalNetworkRequestCheck } from './visualization-local-network-guard'

function frameKey(frame: WebFrameMain) {
  return `${String(frame.processId)}:${frame.frameToken}`
}

/**
 * Whether a request comes from an inline visualization frame or any frame nested inside one:
 * the frame, or one of its ancestors, is a tracked visualization frame or reads as one by URL.
 */
function isFromVisualizationTree(
  frame: WebFrameMain | null | undefined,
  visualizationFrames: ReadonlySet<string>,
) {
  for (let current = frame; current; current = current.parent) {
    if (isInlineVisualizationUrl(current.url) || visualizationFrames.has(frameKey(current))) {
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

export function installInlineVisualizationNavigationGuard(webContents: WebContents) {
  const reachesLocalNetwork = createLocalNetworkRequestCheck()
  const visualizationFrames = new Set<string>()
  /** Frames that loaded an MCP App document; they may not be navigated off it (ADR 0053). */
  const mcpAppFrames = new Set<string>()
  const pruneDetachedFrames = () => {
    const activeFrames = new Set(webContents.mainFrame.framesInSubtree.map(frameKey))
    for (const frames of [visualizationFrames, mcpAppFrames]) {
      for (const key of frames) {
        if (!activeFrames.has(key)) frames.delete(key)
      }
    }
  }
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
  // Electron keeps one `onBeforeRequest` listener per session: every request rule lives here.
  webContents.session.webRequest.onBeforeRequest((details, callback) => {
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
    // (a shared or service worker's) cannot be tied to a visualization: while the window shows any,
    // it fails closed, except for the app's own origin.
    const isFrameless = !details.frame
    const checked = isFrameless
      ? visualizationFrames.size > 0 && !isAppOriginRequest(webContents, details.url)
      : isFromVisualizationTree(details.frame, visualizationFrames)
    if (!checked) {
      callback({ cancel: false })
      return
    }
    // The content policy opens the public web to the frame; a local address is refused here, after
    // resolving the name. Nothing is logged per request.
    void reachesLocalNetwork(details.url).then((cancel) => callback({ cancel }))
  })
}
