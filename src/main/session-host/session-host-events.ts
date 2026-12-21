import { SessionId } from '@shared/types/brand'
import type { SessionHostEventPayload } from '@shared/types/session-host-event'
import { promptCacheWarming } from '../application/prompt-cache-warming'
import type { SessionHostEventHub } from '../application/session-host-event-hub'
import type { SessionHostLiveness } from '../application/session-host-liveness'
import { createLogger } from '../logger'
import { installMcpHostDrainingProbe } from '../mcp-host-draining'
import {
  keepSessionScratchDirectory,
  removeSessionScratchDirectory,
} from '../utils/session-scratch-directory'
import {
  projectWorktreeLaunchFailure,
  projectWorktreeLaunchProgress,
  upsertStreamBufferRunIdentity,
} from '../utils/stream-bridge'
import {
  applyEventToStreamBuffer,
  clearStreamBuffer,
  startStreamBufferFromAgentStart,
} from '../utils/stream-buffer'

const logger = createLogger('session-host-events')

let publishEvent: ((payload: SessionHostEventPayload) => void) | null = null
let eventRuntime: {
  readonly eventHub: SessionHostEventHub
  readonly liveness: SessionHostLiveness
} | null = null
let semanticDiscoverySourceRevision = 0
const semanticDiscoverySourceObservers = new Set<{
  readonly afterRevision: number
  readonly wake: () => void
}>()
const hostEventObservers = new Set<(payload: SessionHostEventPayload) => void>()

function changesSemanticDiscoverySource(payload: SessionHostEventPayload) {
  // A pin or read receipt (opening a Session writes one) changes nothing discovery indexes.
  if (payload.kind === 'session-list-changed') return payload.catalogOnly !== true
  if (payload.kind === 'session-state-changed') return true
  return payload.kind === 'session-transport' && payload.event.type === 'message_end'
}

function notifySemanticDiscoverySourceObservers() {
  for (const observer of [...semanticDiscoverySourceObservers]) {
    if (semanticDiscoverySourceRevision <= observer.afterRevision) continue
    semanticDiscoverySourceObservers.delete(observer)
    observer.wake()
  }
}

/**
 * Scratch files are disposable, so an archived or deleted Session gives its directory up. An
 * unarchived Session may warm its prompt cache again (removal hooks stop it on archive).
 */
function releaseClosedSessionResources(payload: SessionHostEventPayload) {
  if (payload.kind !== 'session-list-changed') return
  if (payload.change === 'unarchived') {
    promptCacheWarming().reopenSession(payload.sessionId)
    keepSessionScratchDirectory(payload.sessionId)
    return
  }
  if (payload.change !== 'archived' && payload.change !== 'deleted') return
  if (payload.change === 'deleted') promptCacheWarming().forgetSession(payload.sessionId)
  void removeSessionScratchDirectory(payload.sessionId).catch((error: unknown) => {
    logger.warn('Could not remove the session scratch directory', {
      sessionId: payload.sessionId,
      error: String(error),
    })
  })
}

function projectHostOwnedRunState(payload: SessionHostEventPayload) {
  releaseClosedSessionResources(payload)
  if (payload.kind === 'session-transport') {
    const sessionId = SessionId(payload.sessionId)
    if (payload.event.type === 'agent_start') {
      startStreamBufferFromAgentStart(sessionId, payload.event)
    }
    applyEventToStreamBuffer(sessionId, payload.event)
    return
  }
  if (payload.kind === 'session-worktree-launch') {
    const sessionId = SessionId(payload.sessionId)
    upsertStreamBufferRunIdentity(sessionId, payload.model, payload.mode)
    if (payload.event.type === 'progress') {
      projectWorktreeLaunchProgress(sessionId, payload.event.progress)
    } else {
      projectWorktreeLaunchFailure(sessionId, payload.event.errorMessage)
    }
    return
  }
  if (payload.kind === 'session-state-changed' && payload.operation === 'run-settled') {
    clearStreamBuffer(SessionId(payload.sessionId))
  }
}

export function currentSemanticDiscoverySourceRevision() {
  return semanticDiscoverySourceRevision
}

export function subscribeSemanticDiscoverySourceChangesAfter(
  afterRevision: number,
  wake: () => void,
) {
  const observer = { afterRevision, wake }
  semanticDiscoverySourceObservers.add(observer)
  notifySemanticDiscoverySourceObservers()
  return () => semanticDiscoverySourceObservers.delete(observer)
}

/** Observe Session Host events in-process without adding a subscription cursor. */
export function subscribeSessionHostEvents(listener: (payload: SessionHostEventPayload) => void) {
  hostEventObservers.add(listener)
  return () => {
    hostEventObservers.delete(listener)
  }
}

export function installSessionHostEventPublisher(
  publisher: (payload: SessionHostEventPayload) => void,
) {
  if (publishEvent) throw new Error('A Session Host event publisher is already installed.')
  publishEvent = publisher
  return () => {
    if (publishEvent === publisher) publishEvent = null
  }
}

export function publishSessionHostEvent(payload: SessionHostEventPayload) {
  publishEvent?.(payload)
  for (const observer of [...hostEventObservers]) {
    try {
      observer(payload)
    } catch (error) {
      logger.warn('A Session Host event observer failed', {
        kind: payload.kind,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
  if (changesSemanticDiscoverySource(payload)) {
    semanticDiscoverySourceRevision += 1
    notifySemanticDiscoverySourceObservers()
  }
}

export function installSessionHostEventRuntime(input: {
  readonly eventHub: SessionHostEventHub
  readonly liveness: SessionHostLiveness
}) {
  if (eventRuntime) throw new Error('A Session Host event runtime is already installed.')
  eventRuntime = input
  const releasePublisher = installSessionHostEventPublisher((payload) => {
    projectHostOwnedRunState(payload)
    input.eventHub.publish(payload)
  })
  // MCP reads admitted while draining skip migration work that could hold the drain open.
  const releaseMcpDrainingProbe = installMcpHostDrainingProbe(() => input.liveness.isDraining())
  return () => {
    releasePublisher()
    releaseMcpDrainingProbe()
    if (eventRuntime === input) eventRuntime = null
  }
}

export function getSessionHostEventRuntime() {
  if (!eventRuntime) throw new Error('The Session Host event runtime is not available.')
  return eventRuntime
}

export function tryGetSessionHostEventRuntime() {
  return eventRuntime
}
