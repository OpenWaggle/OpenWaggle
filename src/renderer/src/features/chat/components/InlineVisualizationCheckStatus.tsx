import type { VisualizationCheckStatus } from '@shared/types/visualization-check'
import { LoaderCircle } from 'lucide-react'

const LABELS = {
  checking: 'Checking…',
  fixing: 'Fixing…',
} as const satisfies Record<VisualizationCheckStatus, string>

/**
 * What the Host's own Visualization check is doing with this visualization (ADR 0111), over the
 * frame, which stays mounted and keeps its state: "Checking…" while the check runs, "Fixing…"
 * while the automatic fix Run for it is pending or running. Nothing here starts a Run.
 */
export function InlineVisualizationCheckStatus({
  status,
}: {
  readonly status: VisualizationCheckStatus | undefined
}) {
  if (status === undefined) return null
  return (
    <div
      role="status"
      data-visualization-check-status={status}
      className="flex items-center gap-2 border-b border-border bg-bg-secondary px-3 py-2 text-xs text-text-secondary"
    >
      <LoaderCircle aria-hidden="true" className="size-3.5 shrink-0 animate-spin text-progress" />
      <span>{LABELS[status]}</span>
    </div>
  )
}
