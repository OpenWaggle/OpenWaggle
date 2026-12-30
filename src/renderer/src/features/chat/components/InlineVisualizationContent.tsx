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
      <div role="alert" className="flex min-h-40 flex-col items-start justify-center gap-3 p-4">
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
        className="flex min-h-40 items-center p-4 text-sm text-text-tertiary"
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

/**
 * Quiet status line shown under a hung visualization frame while keeping the last painted frame
 * mounted (ADR 0111). Reload restores the last reported state; Start fresh appears only when one
 * exists.
 */
export function InlineVisualizationUnresponsiveBar({
  hasSavedState,
  onReload,
  onStartFresh,
}: {
  readonly hasSavedState: boolean
  readonly onReload: () => void
  readonly onStartFresh: () => void
}) {
  return (
    <div
      role="status"
      data-visualization-unresponsive="true"
      className="flex flex-wrap items-baseline gap-x-2 gap-y-1 border-t border-border bg-bg-secondary px-4 py-2 text-xs text-text-tertiary"
    >
      <span>Not responding</span>
      <span aria-hidden="true">·</span>
      <Button
        variant="unstyled"
        type="button"
        className="font-medium text-text-secondary underline-offset-2 hover:text-text-primary hover:underline"
        onClick={onReload}
      >
        Reload
      </Button>
      {hasSavedState ? (
        <>
          <span aria-hidden="true">·</span>
          <Button
            variant="unstyled"
            type="button"
            className="text-text-tertiary underline-offset-2 hover:text-text-primary hover:underline"
            onClick={onStartFresh}
          >
            Start fresh
          </Button>
        </>
      ) : null}
    </div>
  )
}
