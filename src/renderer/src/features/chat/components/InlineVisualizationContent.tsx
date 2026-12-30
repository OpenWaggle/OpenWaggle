import type {
  InlineVisualizationFrameRegisterResult,
  InlineVisualizationReference,
} from '@shared/types/inline-visualization'
import { Button } from '@/shared/ui/Button'
import { unavailableVisualizationMessage } from './inline-visualization-host'

/** Why a visualization is not shown, and what its fallback card offers. */
export interface InlineVisualizationRecovery {
  readonly reason: string
  /** The visualization reported a state before it stopped; Retry brings it back. */
  readonly hasSavedState: boolean
  readonly onRetry: () => void
  readonly onStartFresh: () => void
}

export function InlineVisualizationContent({
  registration,
  recovery,
  frameRef,
  title,
  mode,
  height,
  onLoad,
}: {
  readonly registration: InlineVisualizationFrameRegisterResult | null
  /** Set when the visualization cannot be shown: why, and what the fallback offers. */
  readonly recovery: InlineVisualizationRecovery | null
  readonly frameRef: React.RefObject<HTMLIFrameElement | null>
  readonly title: string
  readonly mode: InlineVisualizationReference['mode']
  readonly height: number
  readonly onLoad: () => void
}) {
  if (recovery) {
    return (
      <div
        role="alert"
        className="flex min-h-40 flex-col items-start justify-center gap-3 rounded-lg border border-border bg-bg-secondary p-4"
      >
        <p className="text-sm text-text-secondary">
          {unavailableVisualizationMessage(recovery.reason)}
        </p>
        {recovery.hasSavedState ? (
          <p className="text-xs text-text-tertiary">Retry brings back your last choices.</p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" type="button" onClick={recovery.onRetry}>
            Retry visualization
          </Button>
          {recovery.hasSavedState ? (
            <Button variant="secondary" type="button" onClick={recovery.onStartFresh}>
              Start fresh
            </Button>
          ) : null}
        </div>
      </div>
    )
  }
  if (!registration) {
    return (
      <div
        role="status"
        className="flex min-h-40 items-center rounded-lg border border-border bg-bg-secondary p-4 text-sm text-text-tertiary"
        style={{ height: `${String(height)}px` }}
      >
        Loading visualization…
      </div>
    )
  }
  return (
    <iframe
      key={registration.registrationId}
      ref={frameRef}
      title={title}
      sandbox="allow-scripts allow-same-origin"
      referrerPolicy="no-referrer"
      data-visualization-mode={mode ?? 'default'}
      className="block w-full border-0 bg-transparent"
      style={{ height: `${String(height)}px` }}
      onLoad={onLoad}
    />
  )
}
