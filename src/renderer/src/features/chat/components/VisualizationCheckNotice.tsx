import type { UIMessage } from '@shared/types/chat-ui'
import { ScanSearch } from 'lucide-react'

function timeLabel(createdAt: Date) {
  return createdAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

/**
 * The row that opens an automatic fix Run: the Host's own Visualization check of the last reply
 * failed, so the Host asked the agent to fix the file (ADR 0111). It stands where a user message
 * would, so the fix folds as its own turn, and it reads as the Host's. The failure record in the
 * message text is for the agent; the person reads the short notice.
 */
export function VisualizationCheckNotice({ message }: { readonly message: UIMessage }) {
  const sources = message.metadata?.visualizationCheck?.sources ?? []
  const names = sources.map((source) => source.title ?? source.sourcePath).join(', ')
  const createdAt = message.createdAt
  const valid = createdAt !== undefined && Number.isFinite(createdAt.getTime())
  return (
    <div
      className="flex w-full min-w-0 items-center justify-end gap-1 text-xs text-text-tertiary"
      data-visualization-check-notice="true"
    >
      <ScanSearch aria-hidden="true" className="size-3 shrink-0" />
      <span className="truncate">Visualization check failed: {names}</span>
      {valid ? (
        <time
          className="shrink-0 text-text-muted"
          dateTime={createdAt.toISOString()}
          title={createdAt.toLocaleString()}
        >
          {timeLabel(createdAt)}
        </time>
      ) : null}
    </div>
  )
}
