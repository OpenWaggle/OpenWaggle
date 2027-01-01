import type {
  InspectCloneDestinationResult,
  RepositoryCloneProgress,
} from '@shared/types/repository-clone'
import { AlertTriangle, FolderOpen, Info, LoaderCircle } from 'lucide-react'
import { useId } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { TextInput } from '@/shared/ui/TextInput'

const MAX_PROGRESS_PERCENT = 100

function CloneDestinationStatus({
  inspection,
  inspecting,
  repositoryLabel,
  existingCloneMessage,
}: {
  readonly inspection: InspectCloneDestinationResult | null
  readonly inspecting: boolean
  readonly repositoryLabel: string
  readonly existingCloneMessage?: string
}) {
  if (inspecting) {
    return (
      <p className="flex items-center gap-1.5 text-xs text-text-tertiary">
        <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
        Checking destination…
      </p>
    )
  }
  if (inspection === null || inspection.status === 'ready') return null
  if (inspection.status === 'existing-clone') {
    return (
      <div className="flex items-start gap-2 rounded-md border border-border bg-bg-tertiary px-3 py-2 text-xs text-text-secondary">
        <Info className="mt-0.5 size-3.5 shrink-0 text-text-secondary" aria-hidden="true" />
        <span>
          {existingCloneMessage ?? (
            <>
              This folder already holds a clone of{' '}
              <span className="font-mono text-text-primary">{repositoryLabel}</span>. Add it as a
              project without cloning again.
            </>
          )}
        </span>
      </div>
    )
  }
  if (inspection.status === 'occupied') {
    return (
      <div
        role="alert"
        className="flex items-start gap-2 rounded-md border border-warning/40 bg-bg-tertiary px-3 py-2 text-xs text-text-primary"
      >
        <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden="true" />
        <span>{inspection.reason}</span>
      </div>
    )
  }
  return (
    <p role="alert" className="text-xs text-error-text">
      {inspection.reason}
    </p>
  )
}

function CloneProgressSection({ progress }: { readonly progress: RepositoryCloneProgress }) {
  const determinate = progress.percent !== null
  return (
    <div className="space-y-2 rounded-md border border-border bg-bg-tertiary px-3 py-2.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="flex min-w-0 items-center gap-1.5 text-text-primary">
          <LoaderCircle className="size-3.5 shrink-0 animate-spin text-accent" aria-hidden="true" />
          <span className="truncate">{progress.message}</span>
        </span>
        {determinate ? (
          <span className="shrink-0 font-mono text-text-secondary tabular-nums">
            {progress.percent}%
          </span>
        ) : null}
      </div>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={MAX_PROGRESS_PERCENT}
        aria-valuenow={progress.percent ?? undefined}
        aria-label={progress.message}
        className="h-1.5 w-full overflow-hidden rounded-full bg-bg"
      >
        <div
          className={cn(
            'h-full rounded-full bg-accent-fill transition-all',
            !determinate && 'w-1/3 animate-pulse',
          )}
          style={determinate ? { width: `${String(progress.percent)}%` } : undefined}
        />
      </div>
    </div>
  )
}

export interface CloneDestinationValues {
  readonly parentDirectory: string
  readonly folderName: string
  readonly folderPlaceholder: string
  readonly fullPathPreview: string
  readonly repositoryLabel: string
  readonly inspection: InspectCloneDestinationResult | null
  readonly inspecting: boolean
  readonly disabled?: boolean
  readonly existingCloneMessage?: string
  readonly progress?: RepositoryCloneProgress | null
  readonly cancelledNotice?: string | null
  readonly error?: string | null
}

export interface CloneDestinationHandlers {
  readonly onParentDirectoryChange: (value: string) => void
  readonly onFolderNameChange: (value: string) => void
  readonly onChooseParentDirectory: () => void
}

/**
 * Shared destination folder picker (Parent folder + Choose…, Folder name, live destination path
 * preview, inspection warnings, and optional progress/error callouts) used by both
 * `CloneAndWorkOnDialog` (#802) and `CloneRepositoryDialog` (#702 story 67).
 */
export function CloneDestinationSection({
  destination,
  handlers,
}: {
  readonly destination: CloneDestinationValues
  readonly handlers: CloneDestinationHandlers
}) {
  const parentInputId = useId()
  const folderInputId = useId()
  const disabled = destination.disabled ?? false
  const progress = destination.progress ?? null
  const cancelledNotice = destination.cancelledNotice ?? null
  const error = destination.error ?? null

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <label htmlFor={parentInputId} className="block text-xs font-medium text-text-secondary">
          Parent folder
        </label>
        <div className="flex items-center gap-2">
          <TextInput
            id={parentInputId}
            inputSize="sm"
            monospace
            value={destination.parentDirectory}
            placeholder="/path/to/projects"
            disabled={disabled}
            onChange={(event) => handlers.onParentDirectoryChange(event.target.value)}
          />
          <Button
            variant="secondary"
            size="sm"
            type="button"
            disabled={disabled}
            className="shrink-0"
            leftIcon={<FolderOpen className="size-3.5" aria-hidden="true" />}
            onClick={handlers.onChooseParentDirectory}
          >
            Choose…
          </Button>
        </div>
      </div>

      <div className="space-y-1">
        <label htmlFor={folderInputId} className="block text-xs font-medium text-text-secondary">
          Folder name
        </label>
        <TextInput
          id={folderInputId}
          inputSize="sm"
          monospace
          value={destination.folderName}
          placeholder={destination.folderPlaceholder}
          disabled={disabled}
          onChange={(event) => handlers.onFolderNameChange(event.target.value)}
        />
      </div>

      {destination.fullPathPreview.length > 0 ? (
        <div className="space-y-1">
          <span className="block text-xs text-text-tertiary">Destination path</span>
          <p className="rounded-md border border-border bg-bg-tertiary px-2.5 py-1.5 font-mono text-xs break-all text-text-secondary">
            {destination.fullPathPreview}
          </p>
        </div>
      ) : null}

      {disabled && progress !== null ? (
        <CloneProgressSection progress={progress} />
      ) : (
        <CloneDestinationStatus
          inspection={destination.inspection}
          inspecting={destination.inspecting}
          repositoryLabel={destination.repositoryLabel}
          {...(destination.existingCloneMessage === undefined
            ? {}
            : { existingCloneMessage: destination.existingCloneMessage })}
        />
      )}

      {cancelledNotice !== null && !disabled ? (
        <p role="status" className="text-xs text-text-secondary">
          {cancelledNotice}
        </p>
      ) : null}

      {error !== null && !disabled ? (
        <div
          role="alert"
          className="rounded-md border border-error/40 bg-bg-tertiary px-3 py-2 text-xs text-error-text"
        >
          {error}
        </div>
      ) : null}
    </div>
  )
}
