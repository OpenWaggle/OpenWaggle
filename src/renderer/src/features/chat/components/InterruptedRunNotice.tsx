import type { RunMode } from '@shared/types/background-run'
import type { SessionBranchId } from '@shared/types/brand'
import type { SupportedModelId } from '@shared/types/llm'
import { AlertTriangle, X } from 'lucide-react'
import { useNow } from '@/shared/hooks/useNow'
import { formatRelativeTime } from '@/shared/lib/format'
import { Button } from '@/shared/ui/Button'

interface InterruptedRunNoticeProps {
  readonly runId: string
  readonly branchId: SessionBranchId
  readonly runMode: RunMode
  readonly model: SupportedModelId | undefined
  readonly interruptedAt: number
  /**
   * The Session Host stopped before the Run finished while this window stayed open. Without it, the
   * Run stopped while the app was closed.
   */
  readonly hostStopped?: boolean
  readonly onDismiss?: (runId: string, branchId: SessionBranchId) => void
}

export function InterruptedRunNotice({
  runId,
  branchId,
  runMode,
  model,
  interruptedAt,
  hostStopped = false,
  onDismiss,
}: InterruptedRunNoticeProps) {
  // Re-read on a slow tick: the card stays up, and "4m ago" must keep counting while it does.
  const now = useNow()
  return (
    <div className="rounded-xl border border-warning/20 bg-warning/10 px-4 py-3 text-text-secondary">
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-text-primary">Run interrupted</p>
              <p className="mt-1 text-sm text-text-tertiary">
                {hostStopped ? (
                  'The Session Host stopped before this run finished.'
                ) : (
                  <>
                    OpenWaggle closed before this {runMode === 'waggle' ? 'Waggle' : 'standard'} run
                    finished. The latest session state was restored without auto-resuming.
                  </>
                )}
              </p>
            </div>
            {onDismiss ? (
              <Button
                variant="unstyled"
                type="button"
                onClick={() => onDismiss(runId, branchId)}
                className="flex size-6 shrink-0 items-center justify-center rounded text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-secondary"
                aria-label="Dismiss interrupted run notice"
              >
                <X className="size-3.5" />
              </Button>
            ) : null}
          </div>
          <div className="mt-2 flex flex-wrap gap-2 text-xs text-text-muted">
            <span className="rounded-md bg-bg-hover px-2 py-0.5">{String(model)}</span>
            <span className="rounded-md bg-bg-hover px-2 py-0.5">
              {formatRelativeTime(interruptedAt, now)}
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}
