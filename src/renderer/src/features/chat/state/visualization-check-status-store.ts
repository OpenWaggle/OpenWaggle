import { VISUALIZATION_CHECK_STATUS_EVENT } from '@shared/constants/visualization-check'
import { safeDecodeUnknown } from '@shared/schema'
import { visualizationCheckStatusValueSchema } from '@shared/schemas/visualization-check'
import type { SessionId } from '@shared/types/brand'
import type { AgentTransportEvent } from '@shared/types/stream'
import type { VisualizationCheckStatus } from '@shared/types/visualization-check'
import { create } from 'zustand'

/**
 * What the Host's own Visualization check is doing with a visualization (ADR 0111): `checking`
 * while its check runs, `fixing` while the automatic fix Run for it is pending or running. Live
 * only, like the `custom` stream event that carries it: nothing is persisted, and a window opened
 * mid-check shows the frame until the next change.
 */
interface VisualizationCheckStatusState {
  readonly byKey: ReadonlyMap<string, VisualizationCheckStatus>
  readonly apply: (
    sessionId: SessionId,
    sourcePath: string,
    state: VisualizationCheckStatus | 'idle',
  ) => void
}

function statusKey(sessionId: SessionId, sourcePath: string) {
  return `${sessionId}\u0000${sourcePath}`
}

export const useVisualizationCheckStatusStore = create<VisualizationCheckStatusState>((set) => ({
  byKey: new Map(),
  apply: (sessionId, sourcePath, state) =>
    set((current) => {
      const key = statusKey(sessionId, sourcePath)
      if (current.byKey.get(key) === (state === 'idle' ? undefined : state)) return current
      const next = new Map(current.byKey)
      if (state === 'idle') next.delete(key)
      else next.set(key, state)
      return { byKey: next }
    }),
}))

/** Whether a stream event is the Host's visualization check status (never a transcript card). */
export function isVisualizationCheckStatusEvent(event: AgentTransportEvent) {
  return event.type === 'custom' && event.name === VISUALIZATION_CHECK_STATUS_EVENT
}

/** Applies the Host's status event; any other event, and a malformed value, change nothing. */
export function trackVisualizationCheckStatus(sessionId: SessionId, event: AgentTransportEvent) {
  if (event.type !== 'custom' || event.name !== VISUALIZATION_CHECK_STATUS_EVENT) return
  const decoded = safeDecodeUnknown(visualizationCheckStatusValueSchema, event.value)
  if (!decoded.success) return
  useVisualizationCheckStatusStore
    .getState()
    .apply(sessionId, decoded.data.sourcePath, decoded.data.state)
}

/** The status over one visualization, or undefined when the Host is doing nothing with it. */
export function useVisualizationCheckStatus(sessionId: SessionId | null, sourcePath: string) {
  return useVisualizationCheckStatusStore((state) =>
    sessionId === null ? undefined : state.byKey.get(statusKey(sessionId, sourcePath)),
  )
}
