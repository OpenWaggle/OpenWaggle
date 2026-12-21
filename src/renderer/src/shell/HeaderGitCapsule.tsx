import type { GitStatusSummary } from '@shared/types/git'
import { FileDiff, GitBranch, GitCommitHorizontal } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'

interface HeaderGitCapsuleProps {
  readonly diffOpen: boolean
  readonly isChatRoute: boolean
  readonly isCommitting: boolean
  readonly status: GitStatusSummary | null
  readonly onToggleDiff: () => void
  readonly onOpenCommit: () => void
}

/**
 * The one rule for counts (`shownDiffCounts`): whenever any line changed, both "+a" and "-d"
 * appear; a clean tree hides the diff and commit controls altogether. Written out here because the
 * header loads with the page and the lazy diff surfaces share `diff-counts.ts`: importing it here
 * created a chunk of its own before a chat is ready (#610 after #611).
 */
function capsuleDiffCounts(status: GitStatusSummary) {
  const { additions, deletions } = status
  const hasLineChanges = additions > 0 || deletions > 0
  const hasChanges = !status.clean || status.filesChanged > 0 || hasLineChanges
  return {
    hasChanges,
    hasLineChanges,
    additions: `+${additions}`,
    deletions: `-${deletions}`,
  }
}

export function HeaderGitCapsule({
  diffOpen,
  isChatRoute,
  isCommitting,
  status,
  onToggleDiff,
  onOpenCommit,
}: HeaderGitCapsuleProps) {
  if (status === null) return null

  const branchName = status.branch.trim() || null
  const { hasChanges, hasLineChanges, additions, deletions } = capsuleDiffCounts(status)
  if (!branchName && !hasChanges) return null

  const diffTitle = `Changes: ${additions} ${deletions}`

  return (
    <div
      data-qa="header-git-capsule"
      className={cn(
        'no-drag inline-flex h-7 items-center overflow-hidden rounded-md border bg-bg-secondary',
        hasChanges ? 'border-border-light' : 'border-border',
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

      {hasChanges ? (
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
            title={diffTitle}
            className={cn(
              'no-drag inline-flex h-full items-center gap-1 px-2 font-mono text-xs font-medium tabular-nums transition-colors hover:bg-bg-hover disabled:pointer-events-none disabled:opacity-40',
              diffOpen && 'bg-bg-active',
            )}
          >
            <FileDiff aria-hidden="true" className="hidden size-3.5 @max-[720px]/header:block" />
            <span
              className={cn(
                'text-success @max-[720px]/header:hidden',
                !hasLineChanges && 'opacity-75',
              )}
            >
              {additions}
            </span>
            <span
              className={cn(
                'text-error-text @max-[720px]/header:hidden',
                !hasLineChanges && 'opacity-75',
              )}
            >
              {deletions}
            </span>
          </Button>
          <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-border-light" />
          <Button
            variant="unstyled"
            type="button"
            aria-label="Open commit dialog"
            disabled={isCommitting}
            onClick={onOpenCommit}
            title="Open commit dialog"
            className="no-drag inline-flex h-full items-center bg-accent/12 px-2.5 text-xs font-semibold text-accent transition-colors hover:bg-accent/20 disabled:pointer-events-none disabled:opacity-40 @max-[720px]/header:px-2"
          >
            <GitCommitHorizontal
              aria-hidden="true"
              className="hidden size-3.5 @max-[720px]/header:block"
            />
            <span className="@max-[720px]/header:hidden">Commit</span>
          </Button>
        </>
      ) : null}
    </div>
  )
}
