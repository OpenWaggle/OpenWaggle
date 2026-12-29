import type { SessionId } from '@shared/types/brand'
import type { InlineVisualizationReference } from '@shared/types/inline-visualization'
import { lazy, Suspense } from 'react'
import { cn } from '@/shared/lib/cn'
import { useChatStore } from '../state/chat-store'

const LazyInlineVisualization = lazy(async () => {
  const module = await import('./InlineVisualization')
  return { default: module.InlineVisualization }
})

function readSessionForReporting(sessionId: SessionId) {
  const state = useChatStore.getState()
  return (
    state.sessionById.get(sessionId) ??
    (state.activeSession?.id === sessionId ? state.activeSession : null)
  )
}

/**
 * Loads `InlineVisualization` and its frame/outcome machinery on demand when a transcript message
 * actually renders a visualization, keeping them off the chat surface's eager chunk. Passes the
 * active-session reader from here so the lazy chunk does not split `chat-store` out of the eager
 * graph.
 */
export function InlineVisualizationSlot({
  sessionId,
  interactionSessionId,
  reference,
}: {
  readonly sessionId: SessionId
  readonly interactionSessionId: SessionId | null
  readonly reference: InlineVisualizationReference
}) {
  const title = reference.title ?? 'Interactive visualization'
  return (
    <Suspense
      fallback={
        <section
          aria-label={title}
          data-visualization-path={reference.path}
          className={cn(
            'inline-visualization-surface relative left-1/2 mx-0 my-3 -translate-x-1/2 overflow-hidden rounded-lg border border-border bg-bg-secondary p-0 text-text-primary',
            reference.mode === 'wide' && 'inline-visualization-wide',
          )}
        >
          <div role="status" className="flex min-h-40 items-center p-4 text-sm text-text-tertiary">
            Loading visualization…
          </div>
        </section>
      }
    >
      <LazyInlineVisualization
        sessionId={sessionId}
        interactionSessionId={interactionSessionId}
        reference={reference}
        readSession={readSessionForReporting}
      />
    </Suspense>
  )
}
