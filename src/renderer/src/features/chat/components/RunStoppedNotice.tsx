import type { SessionRunStopper } from '@shared/types/session-run-activity'
import { CircleStop } from 'lucide-react'
import { runStoppedLabel } from '../lib/run-stopped-row'

/**
 * Who stopped a Run, under its turn (#667): "Stopped by you", "Interrupted by the Queen" and so
 * on, so a stopped Run does not read as a crash. A Run lost with the app keeps its own notice.
 */
export function RunStoppedNotice({ stopper }: { readonly stopper: SessionRunStopper }) {
  const label = runStoppedLabel(stopper)
  return (
    <p
      className="flex items-center gap-1.5 py-1 text-xs text-text-tertiary"
      data-qa="run-stopped-notice"
    >
      <CircleStop className="size-3.5 shrink-0 text-text-muted" aria-hidden="true" />
      {label}
    </p>
  )
}
