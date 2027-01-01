import type { RepositoryPublishResult } from '@shared/types/repository-publish'
import { AlertTriangle, GitBranch, LoaderCircle, RefreshCw } from 'lucide-react'
import { useId } from 'react'
import { Button } from '@/shared/ui/Button'
import { ModalDialog } from '@/shared/ui/ModalDialog'
import { type PublishRepositoryState, usePublishRepository } from '../hooks/usePublishRepository'
import { PublishFormFields } from './PublishRepositoryDialogSections'
import { PublishResultView } from './PublishRepositoryResultView'

interface PublishRepositoryDialogProps {
  readonly projectPath: string
  readonly onClose: () => void
  readonly onPublished?: (
    result: Extract<RepositoryPublishResult, { readonly status: 'published' }>,
  ) => void
}

const ACCENT_BUTTON =
  'inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-transparent bg-accent-fill px-3 text-xs font-medium text-on-accent hover:brightness-110 disabled:cursor-default disabled:opacity-50'

function folderLabel(projectPath: string) {
  const parts = projectPath.split(/[\\/]+/u).filter((part) => part.length > 0)
  return parts.at(-1) ?? projectPath
}

function PublishFormView({
  state,
  onClose,
}: {
  readonly state: PublishRepositoryState
  readonly onClose: () => void
}) {
  if (!state.readyInspection || !state.selectedHost) return null
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault()
        void state.submit()
      }}
    >
      <PublishFormFields
        state={state}
        hosts={state.readyInspection.hosts}
        selectedHost={state.selectedHost}
        branch={state.readyInspection.branch}
      />
      {state.publishResult?.status === 'cancelled' ? (
        <p role="status" className="text-xs text-text-secondary">
          {state.publishResult.message}
        </p>
      ) : null}
      {state.publishResult?.status === 'failed' ? (
        <div
          role="alert"
          className="rounded-md border border-error/40 bg-bg-tertiary px-3 py-2 text-xs text-error-text"
        >
          {state.publishResult.message}
        </div>
      ) : null}
      <div className="flex items-center justify-end gap-2 pt-1">
        <Button variant="secondary" size="sm" disabled={state.submitting} onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant="unstyled"
          type="submit"
          className={ACCENT_BUTTON}
          disabled={!state.canSubmit}
        >
          {state.submitting ? (
            <>
              <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
              Publishing…
            </>
          ) : (
            'Publish repository'
          )}
        </Button>
      </div>
    </form>
  )
}

function PublishDialogBody({
  state,
  onClose,
}: {
  readonly state: PublishRepositoryState
  readonly onClose: () => void
}) {
  if (
    state.publishResult?.status === 'published' ||
    state.publishResult?.status === 'partial-failure'
  ) {
    return <PublishResultView result={state.publishResult} onClose={onClose} />
  }
  if (state.inspecting) {
    return (
      <div className="flex items-center gap-2 py-4 text-xs text-text-secondary">
        <LoaderCircle className="size-4 animate-spin text-accent" aria-hidden="true" />
        <span>Checking connected hosts and accounts…</span>
      </div>
    )
  }
  if (state.inspectError !== null) {
    return (
      <div className="space-y-3">
        <div
          role="alert"
          className="rounded-md border border-error/40 bg-bg-tertiary px-3 py-2 text-xs text-error-text"
        >
          {state.inspectError}
        </div>
        <div className="flex items-center justify-end gap-2">
          <Button variant="secondary" size="sm" onClick={onClose}>
            Close
          </Button>
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<RefreshCw className="size-3.5" aria-hidden="true" />}
            onClick={state.retryInspect}
          >
            Try again
          </Button>
        </div>
      </div>
    )
  }
  if (state.inspection?.status === 'unavailable') {
    return (
      <div className="space-y-3">
        <div
          role="alert"
          className="flex items-start gap-2 rounded-md border border-warning/40 bg-bg-tertiary px-3 py-2.5 text-xs text-text-primary"
        >
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden="true" />
          <span>{state.inspection.message}</span>
        </div>
        <div className="flex items-center justify-end">
          <Button variant="secondary" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    )
  }
  return <PublishFormView state={state} onClose={onClose} />
}

/**
 * Lazy-loaded modal dialog for publishing a local Git repository to a connected host (#702 story
 * 68). Main process displays a native confirmation dialog before creating the remote repository
 * and pushing.
 */
export function PublishRepositoryDialog({
  projectPath,
  onClose,
  onPublished,
}: PublishRepositoryDialogProps) {
  const headingId = useId()
  const state = usePublishRepository({
    projectPath,
    ...(onPublished === undefined ? {} : { onPublished }),
  })

  return (
    <ModalDialog
      labelledBy={headingId}
      dismissible={!state.submitting}
      onClose={onClose}
      className="max-w-lg p-5"
    >
      <div className="space-y-4">
        <div className="space-y-1">
          <h2 id={headingId} className="text-sm font-semibold text-text-primary">
            Publish repository
          </h2>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-text-secondary">
            <span className="font-mono text-text-primary">{folderLabel(projectPath)}</span>
            {state.readyInspection ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 text-text-tertiary">
                  <GitBranch className="size-3 shrink-0" aria-hidden="true" />
                  <span className="font-mono">{state.readyInspection.branch}</span>
                </span>
              </>
            ) : null}
          </p>
        </div>
        <PublishDialogBody state={state} onClose={onClose} />
      </div>
    </ModalDialog>
  )
}
