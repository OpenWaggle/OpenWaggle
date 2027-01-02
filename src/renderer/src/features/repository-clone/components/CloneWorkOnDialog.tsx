import type { InspectCloneDestinationResult } from '@shared/types/repository-clone'
import { CircleDot, GitBranch } from 'lucide-react'
import { useId } from 'react'
import { Button } from '@/shared/ui/Button'
import { ModalDialog } from '@/shared/ui/ModalDialog'
import type { CloneWorkOnSubject } from '../hooks/clone-work-on-types'
import { type StartedCloneSession, useCloneAndWorkOn } from '../hooks/use-clone-and-work-on'
import { CloneDestinationSection } from './CloneDestinationSection'

interface CloneWorkOnDialogProps {
  readonly subject: CloneWorkOnSubject
  /** The forge's name, as the header says it (GitHub, GitLab, TanStack Source). */
  readonly site: string
  /** The request's or the issue's number, as the forge writes it (`#12`, `!12`). */
  readonly reference: string
  /** A line under the header: the request's head branch, or the issue's title. */
  readonly detail: string
  /** Refreshes what the new project changes once the repository is a project. */
  readonly onProjectAdded: () => void
  readonly onClose: () => void
  readonly onStarted: (result: StartedCloneSession) => void
  readonly onWorkOnRefused: (message: string) => void
}

const ACCENT_BUTTON =
  'inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-transparent bg-accent-fill px-3 text-xs font-medium text-on-accent hover:brightness-110 disabled:cursor-default disabled:opacity-50'

function primaryActionLabel(inspection: InspectCloneDestinationResult | null, hasError: boolean) {
  if (hasError) return 'Try again'
  if (inspection?.status === 'existing-clone') return 'Add project and work on this'
  return 'Clone and work on this'
}

/**
 * Modal dialog opened by "Work on this" when the request's or the issue's repository is not yet a
 * project (#702 story 69): picks the destination folder, detects existing clones, clones with live
 * progress and cancellation, adds the project, and opens the new Session.
 */
export function CloneWorkOnDialog({
  subject,
  site,
  reference,
  detail,
  onProjectAdded,
  onClose,
  onStarted,
  onWorkOnRefused,
}: CloneWorkOnDialogProps) {
  const headingId = useId()
  const state = useCloneAndWorkOn({ subject, onProjectAdded, onStarted, onWorkOnRefused, onClose })
  const { repository } = subject
  const repositoryLabel = `${repository.owner}/${repository.repository}`
  const DetailIcon = subject.kind === 'issue' ? CircleDot : GitBranch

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
            <span className="tabular-nums text-text-tertiary">{reference}</span>
          </p>
          <p className="flex items-center gap-1.5 text-xs text-text-tertiary">
            <DetailIcon className="size-3 shrink-0" aria-hidden="true" />
            <span className={subject.kind === 'issue' ? 'truncate' : 'truncate font-mono'}>
              {detail}
            </span>
          </p>
        </div>

        <CloneDestinationSection
          destination={{
            parentDirectory: state.parentDirectory,
            folderName: state.folderName,
            folderPlaceholder: repository.repository,
            fullPathPreview: state.fullPathPreview,
            repositoryLabel,
            inspection: state.inspection,
            inspecting: state.inspecting,
            disabled: state.running,
            existingCloneMessage: `This folder already holds a clone of ${repositoryLabel}. Add it as a project and start working without cloning again.`,
            progress: state.progress,
            cancelledNotice: state.cancelledNotice,
            error: state.error,
          }}
          handlers={{
            onParentDirectoryChange: state.updateParentDirectory,
            onFolderNameChange: state.updateFolderName,
            onChooseParentDirectory: () => void state.chooseParentDirectory(),
          }}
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
