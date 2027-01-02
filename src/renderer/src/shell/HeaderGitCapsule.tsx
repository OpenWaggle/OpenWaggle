import type { GitChangeStats, GitStatusSummary } from '@shared/types/git'
import { FileDiff, GitBranch, GitCommitHorizontal } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'

interface HeaderGitCapsuleProps {
  readonly diffOpen: boolean
  readonly isChatRoute: boolean
  readonly isCommitting: boolean
  readonly status: GitStatusSummary | null
  /** Optional Hive rollup totals synced with Changes `All` scope. */
  readonly rollupCounts?: GitChangeStats | null
  readonly onToggleDiff: () => void
  readonly onOpenCommit: () => void
}

/**
 * The one rule for counts (`shownDiffCounts`): whenever any line changed, both "+a" and "-d"
 * appear; a lineless dirty change (binary, mode, pure rename, submodule) omits line counts rather
 * than showing "+0 -0"; a clean tree hides the diff and commit controls altogether. Written out
 * here because the header loads with the page and the lazy diff surfaces share `diff-counts.ts`:
 * importing it here created a chunk of its own before a chat is ready (#610 after #611).
 */
function effectiveStats(status: GitStatusSummary, rollupCounts?: GitChangeStats | null) {
  return (
    rollupCounts ??
    status.branchChanges ?? {
      additions: status.additions,
      deletions: status.deletions,
      filesChanged: status.filesChanged,
    }
  )
}

function formatCapsuleTitle(
  hasLineChanges: boolean,
  additions: number,
  deletions: number,
  filesLabel: string | null,
) {
  if (hasLineChanges) return `Changes: +${additions} -${deletions}`
  return filesLabel ? `Changes: ${filesLabel}` : 'Changes'
}

function capsuleDiffCounts(status: GitStatusSummary, rollupCounts?: GitChangeStats | null) {
  const { additions, deletions, filesChanged } = effectiveStats(status, rollupCounts)
  const hasLineChanges = additions > 0 || deletions > 0
  const hasWorkingTreeChanges =
    !status.clean || status.filesChanged > 0 || status.additions > 0 || status.deletions > 0
  const hasChanges = hasWorkingTreeChanges || filesChanged > 0 || hasLineChanges
  const filesLabel =
    filesChanged > 0 ? `${filesChanged} ${filesChanged === 1 ? 'file' : 'files'}` : null
  return {
    hasChanges,
    hasWorkingTreeChanges,
    hasLineChanges,
    filesLabel,
    additions: hasLineChanges ? `+${additions}` : null,
    deletions: hasLineChanges ? `-${deletions}` : null,
    title: formatCapsuleTitle(hasLineChanges, additions, deletions, filesLabel),
  }
}

function changesLabel(counts: ReturnType<typeof capsuleDiffCounts>) {
  if (counts.additions !== null && counts.deletions !== null) {
    return (
      <>
        <span className="text-success @max-[720px]/header:hidden">{counts.additions}</span>
        <span className="text-error-text @max-[720px]/header:hidden">{counts.deletions}</span>
      </>
    )
  }
  return counts.filesLabel ? (
    <span className="@max-[720px]/header:hidden">{counts.filesLabel}</span>
  ) : null
}

export function HeaderGitCapsule({
  diffOpen,
  isChatRoute,
  isCommitting,
  status,
  rollupCounts = null,
  onToggleDiff,
  onOpenCommit,
}: HeaderGitCapsuleProps) {
  if (status === null) return null

  const branchName = status.branch.trim() || null
  const counts = capsuleDiffCounts(status, rollupCounts)
  if (!branchName && !counts.hasChanges) return null

  return (
    <div
      data-qa="header-git-capsule"
      className={cn(
        'no-drag inline-flex h-7 items-center overflow-hidden rounded-md border bg-bg-secondary',
        counts.hasChanges ? 'border-border-light' : 'border-border',
      )}
    >
      {branchName ? (
        <span
          data-qa="header-session-branch"
          title={branchName}
          className="inline-flex h-full max-w-36 items-center gap-1.5 px-2 text-xs text-text-tertiary"
        >
          <GitBranch aria-hidden="true" className="size-3 shrink-0" />
          <span className="truncate">{branchName}</span>
        </span>
      ) : null}

      {counts.hasChanges ? (
        <>
          {branchName ? (
            <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-border-light" />
          ) : null}
          <Button
            variant="unstyled"
            type="button"
            aria-label="Changes"
            aria-pressed={diffOpen}
            disabled={!isChatRoute}
            onClick={onToggleDiff}
            title={counts.title}
            className={cn(
              'no-drag inline-flex h-full items-center gap-1 px-2 text-xs font-medium tabular-nums transition-colors hover:bg-bg-hover disabled:pointer-events-none disabled:opacity-40',
              counts.hasLineChanges ? 'font-mono' : 'text-text-secondary',
              diffOpen && 'bg-bg-active',
            )}
          >
            <FileDiff
              aria-hidden="true"
              className={cn(
                'size-3.5',
                counts.hasLineChanges && 'hidden @max-[720px]/header:block',
              )}
            />
            {changesLabel(counts)}
          </Button>
          {counts.hasWorkingTreeChanges ? (
            <>
              <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-border-light" />
              <Button
                variant="unstyled"
                type="button"
                aria-label="Open commit dialog"
                disabled={isCommitting}
                onClick={onOpenCommit}
                title="Open commit dialog"
                className="no-drag inline-flex h-full items-center bg-accent-fill/12 px-2.5 text-xs font-semibold text-accent transition-colors hover:bg-accent-fill/20 disabled:pointer-events-none disabled:opacity-40 @max-[720px]/header:px-2"
              >
                <GitCommitHorizontal
                  aria-hidden="true"
                  className="hidden size-3.5 @max-[720px]/header:block"
                />
                <span className="@max-[720px]/header:hidden">Commit</span>
              </Button>
            </>
          ) : null}
        </>
      ) : null}
    </div>
  )
}
