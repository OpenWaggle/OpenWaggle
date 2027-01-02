import {
  Check,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Minus,
  Plus,
  RotateCcw,
} from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import type { LocalViewedStatus } from '../state/viewed-files-store'

export interface DiffFileActionState {
  readonly canStage: boolean
  readonly canUnstage: boolean
  readonly canRevert: boolean
  /** Disabled reason tooltip when a Worker Run is active on this worktree. */
  readonly disabledReason?: string
}

export interface DiffCardLocalFileHandlers {
  readonly actionStateOf: (filePath: string) => DiffFileActionState | null
  readonly onStageFile: (filePath: string) => void
  readonly onUnstageFile: (filePath: string) => void
  readonly onRevertFile: (filePath: string) => void
}

export interface DiffCardViewedHandlers {
  readonly statusOf: (filePath: string) => LocalViewedStatus
  readonly onToggleViewed: (filePath: string, nextViewed: boolean) => void
}

export function DiffCardCollapseChevron({
  filePath,
  collapsed,
  onToggle,
}: {
  readonly filePath: string
  readonly collapsed: boolean
  readonly onToggle: (filePath: string) => void
}) {
  const Icon = collapsed ? ChevronRight : ChevronDown
  return (
    <Button
      variant="unstyled"
      type="button"
      aria-label={collapsed ? `Expand ${filePath}` : `Collapse ${filePath}`}
      aria-expanded={!collapsed}
      title={collapsed ? 'Expand file' : 'Collapse file'}
      onClick={(event) => {
        event.stopPropagation()
        onToggle(filePath)
      }}
      className="mr-1 inline-flex size-5 shrink-0 items-center justify-center rounded text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-primary"
    >
      <Icon className="size-3.5" aria-hidden="true" />
    </Button>
  )
}

function LocalFileButtons({
  filePath,
  actionState,
  handlers,
}: {
  readonly filePath: string
  readonly actionState: DiffFileActionState
  readonly handlers: DiffCardLocalFileHandlers
}) {
  const disabled = actionState.disabledReason !== undefined
  const buttonClass =
    'inline-flex size-5 items-center justify-center rounded text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-primary disabled:opacity-40'
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5">
      {actionState.canStage ? (
        <Button
          variant="unstyled"
          type="button"
          disabled={disabled}
          title={actionState.disabledReason ?? `Stage ${filePath}`}
          aria-label={`Stage ${filePath}`}
          className={buttonClass}
          onClick={(event) => {
            event.stopPropagation()
            handlers.onStageFile(filePath)
          }}
        >
          <Plus className="size-3" aria-hidden="true" />
        </Button>
      ) : null}
      {actionState.canUnstage ? (
        <Button
          variant="unstyled"
          type="button"
          disabled={disabled}
          title={actionState.disabledReason ?? `Unstage ${filePath}`}
          aria-label={`Unstage ${filePath}`}
          className={buttonClass}
          onClick={(event) => {
            event.stopPropagation()
            handlers.onUnstageFile(filePath)
          }}
        >
          <Minus className="size-3" aria-hidden="true" />
        </Button>
      ) : null}
      {actionState.canRevert ? (
        <Button
          variant="unstyled"
          type="button"
          disabled={disabled}
          title={actionState.disabledReason ?? `Revert ${filePath}`}
          aria-label={`Revert ${filePath}`}
          className={cn(buttonClass, 'hover:text-error-text')}
          onClick={(event) => {
            event.stopPropagation()
            handlers.onRevertFile(filePath)
          }}
        >
          <RotateCcw className="size-3" aria-hidden="true" />
        </Button>
      ) : null}
    </span>
  )
}

function ViewedToggleControl({
  filePath,
  viewed,
}: {
  readonly filePath: string
  readonly viewed: DiffCardViewedHandlers
}) {
  const status = viewed.statusOf(filePath)
  const isViewed = status === 'viewed'
  return (
    <>
      {status === 'changed' ? (
        <span
          title="File changed since you marked it viewed"
          className="rounded-sm bg-bg-tertiary px-1 py-0.5 text-xs font-medium text-text-secondary"
        >
          Changed
        </span>
      ) : null}
      <Button
        variant="unstyled"
        type="button"
        aria-pressed={isViewed}
        aria-label={`Mark ${filePath} as viewed`}
        title={isViewed ? 'Viewed (click to unmark)' : 'Mark file viewed'}
        onClick={(event) => {
          event.stopPropagation()
          viewed.onToggleViewed(filePath, !isViewed)
        }}
        className={cn(
          'inline-flex size-5 shrink-0 items-center justify-center rounded border transition-colors',
          isViewed
            ? 'border-accent/40 bg-diff-stage-bg text-accent'
            : 'border-border bg-bg-secondary text-text-tertiary hover:bg-bg-hover hover:text-text-primary',
        )}
      >
        <Check className="size-3" aria-hidden="true" />
      </Button>
    </>
  )
}

export function DiffCardMetadataControls({
  filePath,
  viewed,
  localActions,
  onOpenOnHost,
  hostSiteName,
}: {
  readonly filePath: string
  readonly viewed?: DiffCardViewedHandlers | null
  readonly localActions?: DiffCardLocalFileHandlers | null
  readonly onOpenOnHost?: ((filePath: string) => void) | null
  readonly hostSiteName?: string
}) {
  const actionState = localActions?.actionStateOf(filePath) ?? null
  return (
    <span className="ml-1.5 inline-flex items-center gap-1 font-sans">
      {actionState && localActions ? (
        <LocalFileButtons filePath={filePath} actionState={actionState} handlers={localActions} />
      ) : null}
      {viewed ? <ViewedToggleControl filePath={filePath} viewed={viewed} /> : null}
      {onOpenOnHost ? (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Open ${filePath} on ${hostSiteName ?? 'host'}`}
          title={`Open on ${hostSiteName ?? 'host'}`}
          onClick={(event) => {
            event.stopPropagation()
            onOpenOnHost(filePath)
          }}
        >
          <ExternalLink className="size-3" aria-hidden="true" />
        </Button>
      ) : null}
    </span>
  )
}
