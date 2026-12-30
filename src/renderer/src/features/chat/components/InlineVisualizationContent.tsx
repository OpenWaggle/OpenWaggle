import type {
  InlineVisualizationFrameRegisterResult,
  InlineVisualizationReference,
} from '@shared/types/inline-visualization'
import { ExternalLink, Maximize2, X } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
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

/**
 * Hover-only floating pill (collapsed) and modal header (expanded) sharing the same Expand/Close
 * button element so modal focus restoration preserves the exact trigger node.
 */
export function InlineVisualizationActions({
  expanded,
  title,
  canOpenInBrowser,
  openingInBrowser,
  buttonRef,
  onToggleExpand,
  onOpenInBrowser,
}: {
  readonly expanded: boolean
  readonly title: string
  readonly canOpenInBrowser: boolean
  readonly openingInBrowser: boolean
  readonly buttonRef: React.RefObject<HTMLButtonElement | null>
  readonly onToggleExpand: () => void
  readonly onOpenInBrowser: () => void
}) {
  const expandLabel = expanded ? 'Close expanded visualization' : 'Expand visualization'
  const buttonSize = expanded ? 'size-8' : 'size-7 pointer-coarse:size-11'
  const iconSize = expanded ? 'size-4' : 'size-3.5'
  return (
    <div
      className={cn(
        expanded
          ? 'sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-border bg-bg/95 px-4 py-2 backdrop-blur'
          : 'absolute top-1.5 right-1.5 z-10 flex items-center gap-0.5 rounded-lg border border-border/70 bg-bg/85 p-0.5 opacity-0 shadow-xs backdrop-blur-sm transition-opacity duration-150 group-hover/visualization:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100',
      )}
    >
      {expanded ? (
        <span className="min-w-0 truncate text-xs font-medium text-text-secondary">{title}</span>
      ) : null}
      <div className={cn('flex shrink-0 items-center', expanded ? 'gap-1' : 'gap-0.5')}>
        {canOpenInBrowser ? (
          <Button
            variant="unstyled"
            type="button"
            disabled={openingInBrowser}
            aria-label="Open visualization in browser"
            title="Open in browser"
            className={cn(
              'flex shrink-0 items-center justify-center rounded-md p-0 text-text-tertiary hover:bg-bg-hover hover:text-text-primary',
              buttonSize,
            )}
            onClick={onOpenInBrowser}
          >
            <ExternalLink className={iconSize} />
          </Button>
        ) : null}
        <Button
          ref={buttonRef}
          variant="unstyled"
          type="button"
          aria-label={expandLabel}
          title={expandLabel}
          className={cn(
            'flex shrink-0 items-center justify-center rounded-md p-0 text-text-tertiary hover:bg-bg-hover hover:text-text-primary',
            buttonSize,
          )}
          onClick={onToggleExpand}
        >
          {expanded ? <X className={iconSize} /> : <Maximize2 className={iconSize} />}
        </Button>
      </div>
    </div>
  )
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
