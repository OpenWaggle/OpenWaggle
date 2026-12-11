import type { GitStatusSummary } from '@shared/types/git'
import { FileDiff } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import { diffCountsText, shownDiffCounts } from '@/shared/lib/diff-counts'
import { Button } from '@/shared/ui/Button'

interface DiffToggleButtonProps {
  readonly error: string | null
  readonly isChatRoute: boolean
  readonly isLoading: boolean
  readonly open: boolean
  readonly projectPath: string | null
  readonly status: GitStatusSummary | null
  readonly onToggle: () => void
}

function diffStatusText(error: string | null, isLoading: boolean) {
  if (isLoading) return 'Loading diff…'
  return error ? 'Git unavailable' : 'Diff unavailable'
}

/**
 * The working tree's counts by the one rule for counts: a side without lines is left out, and a
 * tree without added or removed lines (clean, or changed only in a submodule, a mode or a binary
 * file) shows none, where it read "+0 -0".
 */
function StatusCounts({ status }: { readonly status: GitStatusSummary }) {
  const counts = shownDiffCounts(status.additions, status.deletions)
  if (counts.additions === null && counts.deletions === null) {
    return (
      <span className="text-sm font-medium text-text-tertiary @max-[720px]/header:hidden">
        Changes
      </span>
    )
  }
  return (
    <>
      {counts.additions === null ? null : (
        <span className="text-sm font-medium text-success @max-[720px]/header:hidden">
          {counts.additions}
        </span>
      )}
      {counts.deletions === null ? null : (
        <span className="text-sm font-medium text-error @max-[720px]/header:hidden">
          {counts.deletions}
        </span>
      )}
    </>
  )
}

function statusTitle(status: GitStatusSummary | null) {
  const counts = status ? diffCountsText(status.additions, status.deletions) : ''
  return counts ? `Changes: ${counts}` : 'Changes'
}

export function DiffToggleButton({
  error,
  isChatRoute,
  isLoading,
  open,
  projectPath,
  status,
  onToggle,
}: DiffToggleButtonProps) {
  const disabled = !projectPath || !isChatRoute
  const gitStatusState = isLoading ? 'loading' : error ? 'error' : status ? 'ready' : 'unavailable'

  return (
    <Button
      variant="ghost"
      size="none"
      aria-label="Changes"
      aria-pressed={open}
      onClick={onToggle}
      disabled={disabled}
      className={cn(
        'no-drag gap-1 hover:opacity-80 @max-[720px]/header:h-7 @max-[720px]/header:px-2',
        disabled && 'pointer-events-none opacity-30',
        open && 'opacity-100',
      )}
      title={statusTitle(status)}
      data-git-status-state={gitStatusState}
    >
      <FileDiff aria-hidden="true" className="hidden size-3.5 @max-[720px]/header:block" />
      {status ? (
        <StatusCounts status={status} />
      ) : (
        <span className="text-sm font-medium text-text-tertiary @max-[720px]/header:hidden">
          {diffStatusText(error, isLoading)}
        </span>
      )}
    </Button>
  )
}
