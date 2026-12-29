import type { SessionId } from '@shared/types/brand'
import type {
  InlineVisualizationFrameEndReason,
  InlineVisualizationFrameError,
  InlineVisualizationReadResult,
} from '@shared/types/inline-visualization'

type UnavailableSourceReason = Extract<
  InlineVisualizationReadResult,
  { readonly status: 'unavailable' }
>['reason']

/**
 * What one mounted visualization frame went through, from registration until it unmounts (ADR
 * 0111). The frame code writes it; the error badge and the `visualization.shown` measurement read
 * it. Messages stay on this machine: only a structured summary of them leaves it.
 */
export type InlineVisualizationDiagnosticsEvent =
  | {
      readonly kind: 'mounted'
      readonly instanceId: string
      readonly sessionId: SessionId
      readonly sourcePath: string
    }
  | { readonly kind: 'ready'; readonly instanceId: string }
  | {
      readonly kind: 'error'
      readonly instanceId: string
      readonly error: InlineVisualizationFrameError
    }
  | {
      readonly kind: 'ended'
      readonly instanceId: string
      readonly reason: InlineVisualizationFrameEndReason
    }
  | {
      readonly kind: 'source-unavailable'
      readonly instanceId: string
      readonly reason: UnavailableSourceReason
    }
  | { readonly kind: 'unmounted'; readonly instanceId: string }

type DiagnosticsListener = (event: InlineVisualizationDiagnosticsEvent) => void

const listeners = new Set<DiagnosticsListener>()

/** Records what a mounted frame went through. Listeners that throw do not stop the others. */
export function reportInlineVisualizationDiagnostics(event: InlineVisualizationDiagnosticsEvent) {
  for (const listener of listeners) {
    try {
      listener(event)
    } catch {
      // A measurement listener must never break the visualization it measures.
    }
  }
}

export function subscribeInlineVisualizationDiagnostics(listener: DiagnosticsListener) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
