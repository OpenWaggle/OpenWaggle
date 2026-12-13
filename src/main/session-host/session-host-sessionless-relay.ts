import { isAllowedClientRequestUrl } from '@shared/schemas/session-host-machine-events'
import type { IpcEventPayload } from '@shared/types/ipc'
import type {
  ClientOpenUrlRequest,
  SessionHostEventPayload,
} from '@shared/types/session-host-event'
import { openExternal } from '../desktop-ui'
import { createLogger } from '../logger'
import { broadcastToWindows } from '../utils/broadcast'

const logger = createLogger('session-host/client-requests')

/**
 * Request ids remembered as handled. The Host replays recent events when a subscription starts
 * again, so a request may arrive twice; it must open the browser once.
 */
const HANDLED_CLIENT_REQUEST_LIMIT = 64

type GitOperationProgress = IpcEventPayload<'git:stacked-action:progress'>

/**
 * Handles the Host's requests to this desktop app (ADR 0079): each request id once, never after
 * it expired, and only for a URL the Host is allowed to ask for.
 */
export class ClientRequestHandler {
  private readonly handled = new Set<string>()

  private readonly open: (url: string) => Promise<void>

  constructor(open: (url: string) => Promise<void>) {
    this.open = open
  }

  /** Whether the request was acted on now. */
  handle(request: ClientOpenUrlRequest, now = Date.now()) {
    if (this.handled.has(request.requestId)) return false
    this.remember(request.requestId)
    if (request.expiresAt <= now) {
      logger.info('Ignored an expired request from the Session Host', { purpose: request.purpose })
      return false
    }
    if (!isAllowedClientRequestUrl(request.url)) {
      logger.warn('Refused a URL the Session Host asked to open', { purpose: request.purpose })
      return false
    }
    void this.open(request.url).catch((error: unknown) => {
      logger.warn('Could not open the URL the Session Host asked for', {
        purpose: request.purpose,
        error: error instanceof Error ? error.message : String(error),
      })
    })
    return true
  }

  private remember(requestId: string) {
    this.handled.add(requestId)
    if (this.handled.size <= HANDLED_CLIENT_REQUEST_LIMIT) return
    const oldest = this.handled.values().next()
    if (!oldest.done) this.handled.delete(oldest.value)
  }
}

const clientRequests = new ClientRequestHandler((url) => openExternal(url))
const gitProgressTargets = new Map<string, (progress: GitOperationProgress) => void>()

/**
 * Sends the progress of the Host's git operation `operationId` to `deliver` until the returned
 * function is called. The window that started the operation registers it; nobody else sees it.
 */
export function routeGitOperationProgress(
  operationId: string,
  deliver: (progress: GitOperationProgress) => void,
) {
  gitProgressTargets.set(operationId, deliver)
  return () => {
    if (gitProgressTargets.get(operationId) === deliver) gitProgressTargets.delete(operationId)
  }
}

/**
 * Relays a sessionless event of machine work to the windows, on the channels the window used
 * before the Host owned this work. False for every other event.
 */
export function relaySessionlessMachineEvent(payload: SessionHostEventPayload) {
  if (payload.kind === 'provider-sign-in-status') {
    broadcastToWindows('auth:oauth-status', payload.status)
    return true
  }
  if (payload.kind === 'git-operation-progress') {
    const { operationId, workingPath, progress } = payload
    gitProgressTargets.get(operationId)?.({ operationId, workingPath, progress })
    return true
  }
  if (payload.kind === 'client-request') {
    clientRequests.handle(payload.request)
    return true
  }
  return false
}
