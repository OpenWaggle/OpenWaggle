import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import type {
  InspectCloneDestinationResult,
  RepositoryCloneProgress,
} from '@shared/types/repository-clone'
import { changeRequestNumberText } from '@shared/utils/source-control-presentation'
import { AlertTriangle, FolderOpen, GitBranch, Info, LoaderCircle } from 'lucide-react'
import { useId } from 'react'
import { providerName } from '@/features/change-request-inspector/components'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { ModalDialog } from '@/shared/ui/ModalDialog'
import { TextInput } from '@/shared/ui/TextInput'
import { type StartedCloneSession, useCloneAndWorkOn } from '../hooks/use-clone-and-work-on'

interface CloneAndWorkOnDialogProps {
  readonly page: ChangeRequestPageDetail
  readonly onClose: () => void
  readonly onStarted: (result: StartedCloneSession) => void
  readonly onWorkOnRefused: (message: string) => void
}

const MAX_PROGRESS_PERCENT = 100

const ACCENT_BUTTON =
  'inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-transparent bg-accent-fill px-3 text-xs font-medium text-on-accent hover:brightness-110 disabled:cursor-default disabled:opacity-50'

type CloneState = ReturnType<typeof useCloneAndWorkOn>

function DestinationStatus({
  inspection,
  inspecting,
  repositoryLabel,
}: {
  readonly inspection: InspectCloneDestinationResult | null
  readonly inspecting: boolean
  readonly repositoryLabel: string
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
        <Info className="mt-0.5 size-3.5 shrink-0 text-accent" aria-hidden="true" />
        <span>
          This folder already holds a clone of{' '}
          <span className="font-mono text-text-primary">{repositoryLabel}</span>. Add it as a
          project and start working without cloning again.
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

function CloneDestinationFields({
  state,
  repositoryName,
  repositoryLabel,
}: {
  readonly state: CloneState
  readonly repositoryName: string
  readonly repositoryLabel: string
}) {
  const parentInputId = useId()
  const folderInputId = useId()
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
            value={state.parentDirectory}
            placeholder="/path/to/projects"
            disabled={state.running}
            onChange={(event) => state.updateParentDirectory(event.target.value)}
          />
          <Button
            variant="secondary"
            size="sm"
            disabled={state.running}
            className="shrink-0"
            leftIcon={<FolderOpen className="size-3.5" aria-hidden="true" />}
            onClick={() => void state.chooseParentDirectory()}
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
          value={state.folderName}
          placeholder={repositoryName}
          disabled={state.running}
          onChange={(event) => state.updateFolderName(event.target.value)}
        />
      </div>

      {state.fullPathPreview.length > 0 ? (
        <div className="space-y-1">
          <span className="block text-xs text-text-tertiary">Destination path</span>
          <p className="rounded-md border border-border bg-bg-tertiary px-2.5 py-1.5 font-mono text-xs break-all text-text-secondary">
            {state.fullPathPreview}
          </p>
        </div>
      ) : null}

      {state.running && state.progress !== null ? (
        <CloneProgressSection progress={state.progress} />
      ) : (
        <DestinationStatus
          inspection={state.inspection}
          inspecting={state.inspecting}
          repositoryLabel={repositoryLabel}
        />
      )}

      {state.cancelledNotice !== null && !state.running ? (
        <p role="status" className="text-xs text-text-secondary">
          {state.cancelledNotice}
        </p>
      ) : null}

      {state.error !== null && !state.running ? (
        <div
          role="alert"
          className="rounded-md border border-error/40 bg-bg-tertiary px-3 py-2 text-xs text-error-text"
        >
          {state.error}
        </div>
      ) : null}
    </div>
  )
}

function primaryActionLabel(inspection: InspectCloneDestinationResult | null, hasError: boolean) {
  if (hasError) return 'Try again'
  if (inspection?.status === 'existing-clone') return 'Add project and work on this'
  return 'Clone and work on this'
}

/**
 * Modal dialog opened by "Work on this" when the request's repository is not yet a project
 * (#702 story 69): picks the destination folder, detects existing clones, clones with live
 * progress and cancellation, adds the project, and opens the new Session.
 */
export function CloneAndWorkOnDialog({
  page,
  onClose,
  onStarted,
  onWorkOnRefused,
}: CloneAndWorkOnDialogProps) {
  const headingId = useId()
  const state = useCloneAndWorkOn({ page, onStarted, onWorkOnRefused, onClose })
  const { repository, number, url } = page.detail
  const repositoryLabel = `${repository.owner}/${repository.repository}`
  const site = providerName(repository.provider, url)
  const requestRef = changeRequestNumberText(repository.provider, number)

  return (
    <ModalDialog
      labelledBy={headingId}
      dismissible={!state.running}
      onClose={onClose}
      className="max-w-lg p-5"
    >
      <div className="space-y-4">
        <div className="space-y-1">
          <h2 id={headingId} className="text-sm font-semibold text-text-primary">
            Clone and work on this
          </h2>
          <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-text-secondary">
            <span>{site}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-text-primary">{repository.host}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-text-primary">{repositoryLabel}</span>
            <span className="tabular-nums text-text-tertiary">{requestRef}</span>
          </p>
          <p className="flex items-center gap-1.5 text-xs text-text-tertiary">
            <GitBranch className="size-3 shrink-0" aria-hidden="true" />
            <span className="truncate font-mono">{page.detail.headRef}</span>
          </p>
        </div>

        <CloneDestinationFields
          state={state}
          repositoryName={repository.repository}
          repositoryLabel={repositoryLabel}
        />

        <div className="flex items-center justify-end gap-2 pt-1">
          {state.running ? (
            <Button
              variant="secondary"
              size="sm"
              disabled={!state.canCancel}
              onClick={state.cancel}
            >
              {state.cancelling ? 'Cancelling…' : 'Cancel'}
            </Button>
          ) : (
            <>
              <Button variant="secondary" size="sm" onClick={onClose}>
                Cancel
              </Button>
              <Button
                variant="unstyled"
                className={ACCENT_BUTTON}
                disabled={!state.canSubmit}
                onClick={() => void state.start()}
              >
                {primaryActionLabel(state.inspection, state.error !== null)}
              </Button>
            </>
          )}
        </div>
      </div>
    </ModalDialog>
  )
}
