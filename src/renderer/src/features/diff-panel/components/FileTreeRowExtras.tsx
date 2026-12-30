import { Check, MessageSquare, Minus, Plus, RotateCcw } from 'lucide-react'
import { Button } from '@/shared/ui/Button'
import type { LocalViewedStatus } from '../state/viewed-files-store'
import type { DiffCardLocalFileHandlers, DiffFileActionState } from './DiffCardHeaderControls'

interface FileTreeRowExtrasProps {
  readonly filePath: string
  readonly viewedStatus?: LocalViewedStatus
  readonly commentCount?: number
  readonly localFileActions?: DiffCardLocalFileHandlers | null
}

function RowHoverActions({
  filePath,
  actionState,
  handlers,
}: {
  readonly filePath: string
  readonly actionState: DiffFileActionState
  readonly handlers: DiffCardLocalFileHandlers
}) {
  const disabled = actionState.disabledReason !== undefined
  return (
    <span className="hidden items-center gap-0.5 group-hover/file-row:inline-flex group-focus-within/file-row:inline-flex">
      {actionState.canStage ? (
        <Button
          variant="unstyled"
          type="button"
          disabled={disabled}
          aria-label={`Stage ${filePath}`}
          title={actionState.disabledReason ?? `Stage ${filePath}`}
          onClick={(event) => {
            event.stopPropagation()
            handlers.onStageFile(filePath)
          }}
          className="inline-flex size-4 items-center justify-center rounded text-text-tertiary hover:bg-bg-active hover:text-accent disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Plus className="size-3" aria-hidden="true" />
        </Button>
      ) : null}
      {actionState.canUnstage ? (
        <Button
          variant="unstyled"
          type="button"
          disabled={disabled}
          aria-label={`Unstage ${filePath}`}
          title={actionState.disabledReason ?? `Unstage ${filePath}`}
          onClick={(event) => {
            event.stopPropagation()
            handlers.onUnstageFile(filePath)
          }}
          className="inline-flex size-4 items-center justify-center rounded text-text-tertiary hover:bg-bg-active hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Minus className="size-3" aria-hidden="true" />
        </Button>
      ) : null}
      {actionState.canRevert ? (
        <Button
          variant="unstyled"
          type="button"
          disabled={disabled}
          aria-label={`Revert ${filePath}`}
          title={actionState.disabledReason ?? `Revert ${filePath}`}
          onClick={(event) => {
            event.stopPropagation()
            handlers.onRevertFile(filePath)
          }}
          className="inline-flex size-4 items-center justify-center rounded text-text-tertiary hover:bg-bg-active hover:text-error-text disabled:cursor-not-allowed disabled:opacity-40"
        >
          <RotateCcw className="size-3" aria-hidden="true" />
        </Button>
      ) : null}
    </span>
  )
}

function ViewedStatusMark({ status }: { readonly status?: LocalViewedStatus }) {
  if (status === 'viewed') {
    return (
      <span title="Viewed" className="inline-flex shrink-0 items-center">
        <Check className="size-3 text-success" aria-label="Viewed" />
      </span>
    )
  }
  if (status === 'changed') {
    return (
      <span
        aria-label="Changed since viewed"
        title="Changed since viewed"
        className="size-1.5 shrink-0 rounded-full bg-accent"
      />
    )
  }
  return null
}

/**
 * Compact per-file indicators (Viewed/Changed, comment count) and hover-revealed local
 * Stage / Unstage / Revert buttons rendered on Changed-file navigator rows.
 */
export function FileTreeRowExtras({
  filePath,
  viewedStatus,
  commentCount = 0,
  localFileActions,
}: FileTreeRowExtrasProps) {
  const actionState = localFileActions?.actionStateOf(filePath) ?? null

  return (
    <span className="ml-auto flex shrink-0 items-center gap-1">
      {actionState && localFileActions ? (
        <RowHoverActions
          filePath={filePath}
          actionState={actionState}
          handlers={localFileActions}
        />
      ) : null}
      {commentCount > 0 ? (
        <span
          title={`${String(commentCount)} review comment${commentCount === 1 ? '' : 's'}`}
          className="inline-flex items-center gap-0.5 text-xs tabular-nums text-accent"
        >
          <MessageSquare className="size-2.5" aria-hidden="true" />
          <span>{commentCount}</span>
        </span>
      ) : null}
      {viewedStatus === undefined ? null : <ViewedStatusMark status={viewedStatus} />}
    </span>
  )
}
