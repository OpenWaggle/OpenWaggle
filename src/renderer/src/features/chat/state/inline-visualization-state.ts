import {
  MAX_INLINE_VISUALIZATION_STATE_BYTES,
  MAX_INLINE_VISUALIZATION_STATE_DEPTH,
  MAX_INLINE_VISUALIZATION_STATE_NODES,
} from '@shared/constants/inline-visualization'
import { safeDecodeUnknown } from '@shared/schema'
import { jsonValueSchema } from '@shared/schemas/validation'
import type { AgentSendPayload, InlineVisualizationContext } from '@shared/types/agent'
import type { SessionId } from '@shared/types/brand'
import type { JsonValue } from '@shared/types/json'

interface MountedVisualizationState extends InlineVisualizationContext {
  readonly instanceId: string
  readonly sessionId: SessionId
  readonly sequence: number
}

const mountedStates = new Map<string, MountedVisualizationState>()
let sequence = 0

type VisualizationFollowUpDispatcher = (payload: AgentSendPayload) => Promise<boolean>
const followUpDispatchers = new Map<SessionId, VisualizationFollowUpDispatcher>()

export function registerVisualizationFollowUpDispatcher(
  sessionId: SessionId,
  dispatcher: VisualizationFollowUpDispatcher,
) {
  followUpDispatchers.set(sessionId, dispatcher)
  return () => {
    if (followUpDispatchers.get(sessionId) === dispatcher) followUpDispatchers.delete(sessionId)
  }
}

export function dispatchVisualizationFollowUp(sessionId: SessionId, payload: AgentSendPayload) {
  const dispatcher = followUpDispatchers.get(sessionId)
  return dispatcher ? dispatcher(payload) : Promise.resolve(false)
}

/**
 * The last state each visualization source reported, kept after its frame is parked or unmounted.
 * A reloaded frame receives it as `window.openai.visualizationState`, so a fragment can restore the
 * user's choices instead of reporting its defaults as if the user had reset them. Insertion order
 * doubles as recency, which bounds memory in long sessions.
 */
const MAX_RETAINED_STATES = 128
const retainedStates = new Map<string, JsonValue>()

function retainedStateKey(sessionId: SessionId, sourcePath: string) {
  return `${sessionId}\u0000${sourcePath}`
}

export function retainInlineVisualizationState(
  sessionId: SessionId,
  sourcePath: string,
  state: JsonValue | null,
) {
  const key = retainedStateKey(sessionId, sourcePath)
  retainedStates.delete(key)
  if (state === null) return
  retainedStates.set(key, state)
  while (retainedStates.size > MAX_RETAINED_STATES) {
    const oldest = retainedStates.keys().next()
    if (oldest.done) break
    retainedStates.delete(oldest.value)
  }
}

export function retainedInlineVisualizationState(sessionId: SessionId, sourcePath: string) {
  const key = retainedStateKey(sessionId, sourcePath)
  const state = retainedStates.get(key)
  if (state === undefined) return null
  // A restore counts as use, so a long-lived visualization is not evicted ahead of newer ones.
  retainedStates.delete(key)
  retainedStates.set(key, state)
  return state
}

function hasBoundedJsonShape(value: unknown) {
  const pending: { readonly depth: number; readonly value: unknown }[] = [{ depth: 0, value }]
  const seen = new WeakSet()
  let nodes = 0

  while (pending.length > 0) {
    const current = pending.pop()
    if (!current) break
    nodes += 1
    if (
      nodes > MAX_INLINE_VISUALIZATION_STATE_NODES ||
      current.depth > MAX_INLINE_VISUALIZATION_STATE_DEPTH
    ) {
      return false
    }
    if (
      current.value === null ||
      typeof current.value === 'string' ||
      typeof current.value === 'boolean' ||
      (typeof current.value === 'number' && Number.isFinite(current.value))
    ) {
      continue
    }
    if (typeof current.value !== 'object' || seen.has(current.value)) return false
    seen.add(current.value)
    const children = Array.isArray(current.value) ? current.value : Object.values(current.value)
    for (const child of children) pending.push({ depth: current.depth + 1, value: child })
  }

  return true
}

export function decodeInlineVisualizationState(value: unknown) {
  if (!hasBoundedJsonShape(value)) return null
  const decoded = safeDecodeUnknown(jsonValueSchema, value)
  if (!decoded.success) return null
  const serialized = JSON.stringify(decoded.data)
  if (new TextEncoder().encode(serialized).byteLength > MAX_INLINE_VISUALIZATION_STATE_BYTES) {
    return null
  }
  return decoded.data
}

export function reportInlineVisualizationState(input: {
  readonly instanceId: string
  readonly sessionId: SessionId
  readonly sourcePath: string
  readonly title: string
  readonly state: JsonValue
}) {
  sequence += 1
  mountedStates.set(input.instanceId, { ...input, sequence })
}

export function clearInlineVisualizationState(instanceId: string) {
  mountedStates.delete(instanceId)
}

export function latestInlineVisualizationContext(sessionId: SessionId) {
  let latest: MountedVisualizationState | null = null
  for (const value of mountedStates.values()) {
    if (value.sessionId !== sessionId || (latest && value.sequence <= latest.sequence)) continue
    latest = value
  }
  if (!latest) return null
  return { title: latest.title, sourcePath: latest.sourcePath, state: latest.state }
}

export function withInlineVisualizationContext(sessionId: SessionId, payload: AgentSendPayload) {
  if (payload.visualizationContext) return payload
  const visualizationContext = latestInlineVisualizationContext(sessionId)
  return visualizationContext ? { ...payload, visualizationContext } : payload
}

export function clearInlineVisualizationStatesForTests() {
  mountedStates.clear()
  retainedStates.clear()
  sequence = 0
}
