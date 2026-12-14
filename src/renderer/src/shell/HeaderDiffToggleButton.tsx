import type { GitStatusSummary } from '@shared/types/git'
import { FileDiff } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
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
 * The one rule for counts (`shownDiffCounts`): a side without lines is left out, and a tree
 * without added or removed lines shows none, where it read "+0 -0": clean, or changed only in a
 * mode, a binary file or a submodule, whose "Subproject commit" lines Status counts as none
 * (status-parse). It is written out here because the header loads with the page and the lazy
 * surfaces share `diff-counts.ts`: imported here too, it was a chunk of its own, one more request
 * before a chat is ready.
 */
function statusCounts(status: GitStatusSummary | null) {
  const additions = status?.additions ?? 0
  const deletions = status?.deletions ?? 0
  const shown = {
    additions: additions > 0 ? `+${additions}` : null,
    deletions: deletions > 0 ? `-${deletions}` : null,
  }
  return { shown, counts: [shown.additions, shown.deletions].filter(Boolean).join(' ') }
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
  const { shown, counts } = statusCounts(status)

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
      title={counts ? `Changes: ${counts}` : 'Changes'}
      data-git-status-state={gitStatusState}
    >
      <FileDiff aria-hidden="true" className="hidden size-3.5 @max-[720px]/header:block" />
      {shown.additions ? (
        <span className="text-sm font-medium text-success @max-[720px]/header:hidden">
          {shown.additions}
        </span>
      ) : null}
      {shown.deletions ? (
        <span className="text-sm font-medium text-error @max-[720px]/header:hidden">
          {shown.deletions}
        </span>
      ) : null}
      {counts ? null : (
        <span className="text-sm font-medium text-text-tertiary @max-[720px]/header:hidden">
          {status ? 'Changes' : diffStatusText(error, isLoading)}
        </span>
      )}
    </Button>
  )
}
